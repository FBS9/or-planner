export const FIELDS = ['number', 'date', 'time', 'hospital', 'surgeon', 'procedure', 'status', 'scheduled'] as const

const text = (description: string) => ({ type: 'string', description })

/** The model can only answer in this shape. */
export const SCHEMA = {
  type: 'object',
  additionalProperties: false,
  required: ['kind', 'accountName', 'scheduledColumnVisible', 'visibleRowCount', 'rows'],
  properties: {
    kind: { type: 'string', enum: ['scheduled', 'auto', 'history', 'unknown'], description: 'Which Salesforce list this is.' },
    accountName: text('Hospital named in the page header or breadcrumb. Empty if none is visible.'),
    scheduledColumnVisible: { type: 'boolean', description: 'True only if a separate Scheduled or Scheduled Start Date column can be seen.' },
    visibleRowCount: { type: 'integer', description: 'Number of case rows or cards visible, counted before copying them.' },
    rows: {
      type: 'array',
      items: {
        type: 'object',
        additionalProperties: false,
        required: ['number', 'date', 'time', 'hospital', 'category', 'procedure', 'surgeon', 'scheduled', 'status', 'unclear'],
        properties: {
          number: text('Procedure number, a C followed by digits. Empty if the list has no such column.'),
          date: text('Procedure date or scheduled date of the row, as shown.'),
          time: text('Time as shown, with AM or PM. Empty if no time is shown.'),
          hospital: text('Hospital shown on this row. Empty if the row itself shows none.'),
          category: text('Business category, such as General Surgery.'),
          procedure: text('Procedure name, exactly as shown.'),
          surgeon: text('Surgeon name, exactly as shown.'),
          scheduled: text('Date in the Scheduled or Scheduled Start Date column. Empty if the cell is blank or the column is not visible.'),
          status: text('Status as shown, such as Completed or OnSite.'),
          unclear: { type: 'array', items: { type: 'string', enum: FIELDS }, description: 'Fields of this row that are cut off, blurry or otherwise not certain.' },
        },
      },
    },
  },
} as const

export const PROMPT = `Copy the case rows out of this Salesforce screenshot. The result closes out real surgical cases, so a wrong value is much worse than an empty one.

Copy what is on the screen. Do not correct spelling, shorten names, fill gaps from other rows, or decide what a row means.

There are three lists.

"scheduled": the Scheduled Procedures list.
- On a computer it is a table with date, time, hospital, category, procedure and surgeon on every row, and often a "Cancel Scheduled Procedure" button. The column headers may be scrolled out of view.
- On a phone it is a list of cards. The page may be titled "Reconcile Procedures" with the "Scheduled Procedures" tab selected. The hospital is the large text on the left, with category, procedure and surgeon below it. Date and time are on the right.
- "scheduled" and "status" stay empty for these rows. The row's date goes in "date".

"history": the Procedures list of one hospital account.
- A table with Surgeon, Procedure Date, Product Family Type, Business Category, Procedure Name, Scheduled Start Date and Status. Headers may be shortened, such as "Scheduled ...".
- The hospital is only in the header, after "Accounts >". Put it in accountName and leave "hospital" empty on the rows.
- It can be cropped so that the header, or some columns, are missing. It is still "history".
- Product Family Type, such as "da Vinci", is not a hospital, category or scheduled date. Leave it out.
- The Scheduled Start Date cell is blank on many rows. Check it row by row, following the horizontal lines. Never carry a date over from the row above or below, or from the Procedure Date column.
- A row with status OnSite often has no surgeon or procedure. Copy it anyway, with those fields empty. Empty is not unclear.

"auto": the Auto Reconciled Cases list, titled "Cloud Login".
- A table with Procedure Date (Local), Procedure, Hospital Name, System Serial No, Category, Procedure Name, Primary Surgeon, Case Coverage and Support Reason.
- The first column holds both date and time. Put the date in "date" and the time in "time".
- The Procedure column is a number such as C12345678. Copy every digit into "number". If any digit is uncertain, list "number" in "unclear".
- Leave out the serial number, Case Coverage and Support Reason. "scheduled" and "status" stay empty.

Anything else is "unknown", with no rows.

Rules for rows:
- One entry per visible row, top to bottom. Count the rows first and make sure the number of entries is the same.
- Two rows can be identical. They are two separate cases, so copy both.
- Rows at the top or bottom edge may be partly cut off. Copy the parts you can read, and list a field in "unclear" if the cut makes it uncertain.
- Row color means nothing. It is the mouse pointer or a selection.
- Leave out menus, buttons, filters, row numbers and checkboxes.
- Never copy a patient name or a medical record number.`
