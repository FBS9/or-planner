# OR Planner

A planner for robotic cases. Plan the week, fast track cases, then reconcile them against Salesforce from screenshots.

## How a case moves

1. **Planned.** Type it in the bar, like "Whitfield cholecystectomy Thursday 9:15", or tap the plus.
2. **Fast tracked.** Entered in Salesforce ahead of time. Tap the case and mark it, or read a *Scheduled Procedures* screenshot.
3. **Reconciled.** It happened. Read a *Procedures* or *Auto Reconciled Cases* screenshot, or tap the case and say so.
4. **Cancelled F/U.** It was fast tracked and did not happen, so it needs a follow-up.

## One board

Every case is one piece, and the pieces move between Day, Week and Months instead of the screen changing. Hollow is fast tracked and still to come, dashed is waiting on Salesforce, solid is done, orange was added on. Weeks with nothing saved are shown as a gap, never as zero.

## Asking

The bar also takes questions. The four suggested ones are counted on the device. Anything else goes to the AI, which picks what to count and writes the sentence. The counting is done by `src/lib/query.ts`, and only totals and the cases asked about are sent. It cannot change the planner.

## Screenshots

The AI only copies the rows it sees, and marks what is hard to read. It decides nothing about your cases. The rules in `src/lib/match/` compare the rows with the planner:

- One clear match is ready to apply. Anything uncertain becomes a question, and is never applied on its own.
- The same case on two screens, or in a screenshot imported twice, counts once.
- A case with no matching fast track is marked **Add on**. Marking it fast tracked later clears that.
- Fast-tracked cases missing from a list that covers their hospital and dates are pointed out.
- When you correct a name, it is remembered for next time.

Everything applied can be undone.

## Running it

```sh
npm install
cp .env.example .env.local   # fill in the values
npm run dev
npm test
npm run build
```

Add `?demo` to the address to try it with invented cases. The demo never touches saved data.

`npm run dev` serves the app without the screenshot reader and the questions, which are Vercel functions in `api/`.

## Where things are

| Folder | What it holds |
| --- | --- |
| `src/lib` | Cases, dates, merging and matching. No screens, fully tested. |
| `src/state` | What is saved on the device, cloud sync, and the import in progress |
| `src/field` | Where each piece sits, and the drawing |
| `src/views` | The board, settling up, setup and the case form |
| `api` | The screenshot reader and the questions |

The planner is saved on the device and works offline. Signed in, it is also kept in the Supabase table `or_planner_sync` (see `supabase_schema.sql`). Changes made on two devices are merged case by case.

## Who can use it

The app is invite only. The rules are in `supabase_access.sql` and the database enforces them: a sign-up needs a matching invite, and syncing and the AI need a row in `app_members`. The first account is the owner, who invites and removes people in Setup. Accounts cannot be added from the Supabase dashboard, because the same rule applies there.

## Keeping the database awake

Supabase pauses a free project after about a week of little use. `api/keep-awake.ts` asks the database for something every six hours. Vercel runs it on the live app only (see `schedules` in `vercel.json`).
