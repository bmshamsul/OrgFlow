# Test cases: push text and "only the responsible person" (PO 2026-12-21 21:09)

Rules under test (decision-register Part H, row 2026-12-21 21:09):

1. A push notification shows the same title and body as the in-app notification (bell, web, phone).
   Titles are cut at 100 characters and bodies at 240, with an ellipsis. **Chat is the exception:** a
   push for a message shows who or where ("New message from ...", "New message in ...") and the fixed
   body "Open OrgFlow to read it", never the message text.
2. A notice goes to the person responsible, not to everyone who holds the right. For an approval: the
   approvers of the current level. After the decision: the requester. For follow-up work (fulfilling a
   requisition, paying a claim or an advance, leave notices, HR onboarding and document reminders):
   the holders of the right whose scope is the **narrowest** that contains the employee
   (own, reports, department, branch, organization). The Owner and organization-wide holders hear
   only when nobody narrower holds it. A person above who did not decide is not notified. Access does
   not change.

Accounts (see `test-accounts.md`; passwords are in your environment file):

| Account | Person | Role in these cases |
|---|---|---|
| `ctg.sales` | Shirin Akter | the requester (Chittagong Sales Office, reports to `ctg.manager`) |
| `ctg.manager` | Mahbub Alam | line manager and branch manager: the approver |
| `intl.sales` | Haoran Lin | Department Head of Sales: the responsible fulfiller (department scope) |
| `sales.head` | Tanvir Ahmed | above Shirin only by a dotted line; must hear nothing |
| `shamsul` | Owner | holds every right; must hear nothing while a narrower holder exists |

Set-up: Requisitions is on; the demo seed has a requisition type such as "Spare parts purchase".
Read each person's notifications in the bell (web) or Notifications (phone).

## N1 Requisition: who hears what

1. Sign in as `ctg.sales`, create and send a requisition (any type, any amount).
   Expected: `ctg.sales` has **no** new notification.
2. Sign in as `ctg.manager`. Expected: one notification "Approval needed" for that requisition.
3. Check `intl.sales`, `sales.head`, `shamsul`, `hr.head`, `finance`. Expected: **no** new notification
   from the request.
4. As `ctg.manager`, open the request in Approvals and approve it.
5. Sign in as `ctg.sales`. Expected: exactly one new notification "Request approved".
6. Sign in as `intl.sales`. Expected: exactly one notification "A requisition is approved and waits to
   be fulfilled" (the department head is the narrowest holder of the fulfil right for Shirin).
7. Check `ctg.manager`, `sales.head`, `shamsul`. Expected: nothing new (`ctg.manager` keeps his
   earlier "Approval needed" only).

## N2 Requisition rejected

1. As `ctg.sales`, send another requisition. As `ctg.manager`, reject it with a comment.
2. Expected: `ctg.sales` gets "Request rejected". Nobody else gets a new notification.

## N3 Fulfiller absent

1. Ask the administrator (or the Owner) to take the fulfil right from the Department Head level, or
   test with a requester in an office where nobody at department level holds it.
2. Approve a requisition. Expected: the branch manager of that office is told; if no branch holder
   either, the organization-wide holders and the Owner are told.

## N4 Leave notice

1. As an employee whose workflow marks leave as notice-only (or with no line manager), record leave.
2. Expected: the line manager (or the first person above with an account) and the department head
   (holder of "manage leave" at the narrowest scope) are told; the branch manager, the Owner and
   others are not.

## N5 Expense claim and advance

1. As `ctg.sales`, send an expense claim and approve it as `ctg.manager`.
2. Expected: only the narrowest holder of the pay right for Shirin is told that it waits to be paid
   (`finance`/`accounts` accounts in the demo hold it at organization scope: they hear it only
   because nobody narrower holds it). The Owner does not hear it while they do.
3. Repeat with an advance request: the same recipients for "An advance is approved and waits to be paid".

## N6 HR reminders

1. Give an employee a document that expires in under 7 days.
2. Expected: the employee is told, and only the narrowest HR viewer of that employee (not every HR
   holder and the Owner).
3. Start an onboarding checklist with a task for "HR". Expected: only the responsible HR holder is told.

## N7 Push on the phone

1. On the phone, allow push (Me > Notifications on this phone). Sign in as `ctg.manager`.
2. From the web as `ctg.sales`, send a requisition. Expected: the phone shows
   "Approval needed" and the same request title as the body, the same text as the bell.
3. Tap it. Expected: the request opens.
4. As `intl.sales` send a chat message to `ctg.manager` while he has no unread messages.
   Expected: the phone shows "New message from Haoran Lin" and the body "Open OrgFlow to read it";
   the message text is **not** shown.
5. A notification with a very long title or body shows an ellipsis (...) at the end.

## N8 No leak through access

1. Sign in as `sales.head` (Tanvir). Expected: he still sees what his role allows, and he gets
   none of the notifications above. Changing who is told did not change who may open anything.


## Escalation stays

- If the responsible approver is on leave on the day or has no sign-in account, the approval request goes to the next person up the reporting line (for example the branch manager when the department head is away). After the decision, again only the requester is told.
