# OR Planner

A planner for robotic cases. Plan the week, fast track cases, then reconcile them against Salesforce from screenshots.

## How a case moves

1. **Planned.** Added by hand under Week, with a date, hospital, surgeon, procedure and time.
2. **Fast tracked.** Entered in Salesforce ahead of time. Tap the bolt, or import a *Scheduled Procedures* screenshot.
3. **Reconciled.** It happened. Import a *Procedures* or *Auto Reconciled Cases* screenshot, or tap the check.
4. **Cancelled F/U.** It was fast tracked and did not happen, so it needs a follow-up.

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

`npm run dev` serves the app without the screenshot reader, which is a Vercel function in `api/`.

## Where things are

| Folder | What it holds |
| --- | --- |
| `src/lib` | Cases, dates, merging and matching. No screens, fully tested. |
| `src/state` | What is saved on the device, cloud sync, and the import in progress |
| `src/views` | The four screens and the case form |
| `api` | The screenshot reader |

The planner is saved on the device and works offline. Signed in, it is also kept in the Supabase table `or_planner_sync` (see `supabase_schema.sql`). Changes made on two devices are merged case by case.
