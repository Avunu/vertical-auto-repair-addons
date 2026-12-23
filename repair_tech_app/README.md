# Repair Technician App

The technician's app, for an iPad on a bay: their jobs, a work timer on each service,
parts and the parts catalogue, digital vehicle inspections with measurements and photos,
their timesheets, and the time clock. It is an installable web app at
**`/repair-tech/app/`**, signed in with the user's ordinary Odoo session.

It replaces `shopfloor_repair` and `shopfloor_repair_mobile`, the OCA Shopfloor version
of the same app. Installing it over them takes their data along and uninstalls them (see
[Replacing shopfloor_repair](#replacing-shopfloor_repair)).

## What a technician can do

| Screen          | What's on it                                                                                                                                                                                                                                                                                                          |
| --------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| My Jobs         | Their own jobs, then those they can pick up: shared through an appointment type they are bookable for, or nobody's yet. Filter by plate, VIN, unit number, customer or work order; scan a work order, plate or VIN to open its job. Below them, the jobs finished in the last two weeks, to add a note or a photo to. |
| Job             | The customer's concern, each accepted service with a Start/Pause/Stop timer and the hours logged (theirs, everyone's, the estimate), the way to its messages and the office's Repair Notes, the vehicle. Start Repair and Finish.                                                                                     |
| Parts           | What the estimate expects and what has gone in: one tap for "used all", a decimal quantity with its lot or serial for the rest, Undo. Scan a part to find it on the job, or to add it when the catalog doesn't know it.                                                                                               |
| Catalog         | Search by name, part number or barcode, filter by category, add a part to the job (and mark it used). It reaches the customer's quote, flagged as added by the technician, with a note on the order for the service advisor. Not in the catalog: **Add a new part** (see below).                                      |
| Inspections     | The job's inspections; start one from a checklist at the odometer reading.                                                                                                                                                                                                                                            |
| Checklist, item | Items by category with their grades. Grading an item: measurements (out-of-spec flagged), the grade in the colours of the customer's report, conditions and recommended actions (the item's usual ones first), a note, photos. Saving moves on to the next ungraded item; complete once all are graded.               |
| Timesheets      | Their job time by day beside the clocked time. Correct an entry's times or job, move some of its time to another job, add a break to a day (it comes off every entry and clocked period it touches), move or remove a break, correct a clock-in.                                                                      |
| Job messages    | The job's conversation with the office, by day: their messages and photos on one side, the office's on the other. Opening it marks it read.                                                                                                                                                                           |
| Messages        | Every job they talk to the office about, the latest first, with its unread count; turn on notifications here.                                                                                                                                                                                                         |

Always in the header: Clock in/out with today's hours, and Scan. Along the bottom of
every screen, while they have timers open, the timer tray: the running timer with Pause
and Stop, and a sheet with every open timer as a card, to pause, resume (switching from
the one running), stop, open its job, or send the job a note without leaving the screen.
A paused timer has its time logged and waits in the tray; Stop logs it and takes it out.

The rules are the shop's, not the app's: one running timer per technician (starting
another pauses the first at the same instant), the first timer of the day clocks them
in, clocking out pauses the timer, a draft job can be diagnosed but not started, no two
timesheet entries of one technician overlap.

## Messages between the shop and the office

Each repair order carries a conversation between the technicians and the office. Both
sides are internal notes on the order, so the customer never sees them.

- **From the shop:** a technician writes on the job's Messages tab (or from the timer
  tray). The message goes to everyone who works repair orders in Odoo (Inventory / User)
  and isn't a technician, plus the order's Responsible and Service Advisor.
- **From the office:** a note logged on the order ("Log note" in the chatter, or Reply
  in the Inbox to a technician's message) goes to the order's technician and every
  technician who has written in its conversation. "Send message", which may email the
  customer, is left alone.
- Either way it lands in the recipient's **Inbox**, never as an email, whatever their
  notification preference, and stays unread until they read it. The office's **Repairs >
  Shop Messages** lists the orders with a message they haven't read yet.
- **Push:** each technician taps **Turn on notifications** once per device, on the
  Messages screen. The device registers with Odoo's own Web Push (the VAPID keys Odoo
  generates), so every message to them is pushed to it; a tap on the notification opens
  the job's conversation. On an iPad this needs the app opened from its Home Screen icon
  (iPadOS 16.4+). Office users get Odoo's own desktop notifications once they allow them
  in their browser.
- **Repair Notes:** every message from a technician (the timer tray's notes and the
  new-part messages included) also goes at the bottom of the order's Repair Notes, as
  written, without its author and time (the conversation has them); photos are counted
  there and stay in the conversation. The office edits the notes like any field, and
  they print at the bottom of the repair order. The office's own notes in the chatter
  stay out of them. The app shows the notes read-only.
  `repair.order.shop_last_message_id` is set once the message and the notes are saved,
  for automation rules to act on.
- **Photos** come from the camera or from the device's gallery, several at a time.

## Parts that aren't in the catalog

When a search finds nothing (or the part listed isn't the one), **Add a new part**, at
the top of the catalog, takes the part number off the box or the parts slip (what was
searched for, when it has a digit), a description, the quantity, whether it's used
already, and photos of the part or the slip.

A scan that matches nothing, on the job's Parts or in the catalog, offers the same form
with the scanned code as the part's barcode, so the next scan finds it. A hardware
scanner types into the catalog's search box instead: there a UPC or EAN code (its check
digit right) counts as a scan. A scan while the form is open fills in the barcode.

- A barcode or a part number the catalog already has adds that part instead: the
  products' internal references and their vendors' codes count, compared on letters and
  digits only (`bp 100` is `BP-100`). A new part archived after it was taken off its job
  comes back, for review again; a part the office archived stays archived, and the form
  says so.
- Otherwise the part is created: a purchasable good in **Added by the Shop**, at no
  price, in the catalog at once (so the next technician finds it), and on the office's
  **Repairs > Parts to Review** list. It goes on the job like any part added from the
  app, and on its quote at no price.
- The office gets a shop message about it, with the photos.
- **Parts to Review**: set the part's price, cost and category in the list, then **Mark
  Reviewed**: it leaves the list, and the open quotes that carry it at no price are
  priced (warranty repairs stay at no price).
- When the vendor's purchase order is matched to the repair order
  (`repair_purchase_order_match`), its line takes the place of the same part already on
  the job - same product or same part number - carrying over what was used. A created
  part that no job uses any more is archived.

## Setup

1. Give each technician the **Technician** group (Inventory). It implies Inventory /
   User, Timesheets / User and Fleet / User, which the app reads with, and widens
   inspections to every customer vehicle.
2. Link each technician to an employee.
3. Set the company's **Repair Labor Project** (Settings, Repair).
4. Settings, Inventory, **Technician App**: whether technicians may finish jobs, see
   unassigned jobs and jobs they are Responsible for, whether a problem grade needs a
   photo, and the catalogue's page size.

## On an iPad

Open `/repair-tech/app/` in Safari and sign in, then Share, Add to Home Screen. It opens
full screen, keeps the screen on while a timer runs, and badges its icon. A long press
on the icon offers My Jobs, Scan and Timesheets.

It needs HTTPS, as the camera and the service worker do. A new version waits until the
technician taps Update.

### Without a network, or while Odoo is down

The app opens and shows what it last saw, with a banner saying so. It reads up to 20 of
the technician's jobs and their messages ahead, so those open even if nobody has opened
them on that device.

Messages with their photos, inspection photos, timers and clocking in and out keep
working. Each is stored on the device with the time it happened, shows at once (a timer
runs from the moment it was started), and is sent in order when Odoo answers again, by
itself while the app is open, or the next time it is opened. Odoo logs it as of when it
was done, and only once, even if the first answer was lost.

What Odoo refuses by then (the job was closed, the time overlaps an entry made since)
stays on the device with the reason, to try again or discard. After 7 days it is too
late to send: the office enters it. On a shared tablet, what one technician saved waits
until they sign in again.

Everything else needs Odoo and says so: starting and finishing a repair, parts, grading
inspections, and timesheet corrections.

Scanning reads 1D codes, QR, Data Matrix and PDF417 through the camera: the browser's
own `BarcodeDetector` where it has one, else ZXing compiled to WebAssembly (iPad
Safari), which is part of the build, not fetched from a CDN. A Bluetooth or USB scanner
that types the code works anywhere outside a text field. Photos are taken with the rear
camera, or picked from the photo library, and downscaled to 1600 px JPEG on the device
before upload.

## Replacing shopfloor_repair

Install this module where `shopfloor_repair` is installed, and in the same update:

- its records are taken over under the same ids: the Shop Floor Technician group (so
  every technician keeps it), the inspection access rights and record rules, and the
  Technician Note subtype;
- who added which part from the floor is copied to the new field;
- `shopfloor_repair` and `shopfloor_repair_mobile` are uninstalled. Their API keys and
  `shopfloor.app` record go with them; technicians sign in with their Odoo user instead.

The OCA Shopfloor modules they depended on (`shopfloor_base`, `shopfloor_mobile_base`,
…) stay installed; uninstall them separately if nothing else uses them.

## How it is built

The facades in [`models/`](models/) are `@facade` methods of the `repair.tech.app` model
(from [`repair_tech_api`](../repair_tech_api/)): typed with Pydantic in
[`schemas.py`](schemas.py), validated on the way in and out, and called over call_kw on
18.0 or JSON-2 on 19.0. `frontend/api/` is generated from them: the JSON Schema, the
TypeScript types and the typed client. A facade's parameters or result that changes in
Python is a type error in the app.

The frontend is React 19 with the React Compiler, TypeScript 7, Astryx, TanStack Router
and TanStack Query, built by Vite 8 into `static/dist/`. The build is Rust throughout:
Rolldown and Oxc, the React Compiler as `oxc-transform-react`, StyleX as `@stylexswc`.
The query cache persists to IndexedDB for the offline start. What a technician does goes
through the outbox (`frontend/data/outbox.ts`), also in IndexedDB, to the `perform`
facade, which runs the action's own facade as of when it happened; the screens put it on
top of the last answers (`frontend/data/pending.ts`). `AGENTS.md` here is Astryx's
guidance for working on the UI.

```sh
cd repair_tech_app
pnpm install
pnpm run generate   # after changing a facade or a schema
pnpm run check      # tsc, oxlint, and generated files up to date
pnpm test           # Vitest
pnpm run build      # tsc, then vite build
```

`odoo module build` builds it in the dev shell, `devenv up` keeps it built, and Nix
builds it into the deployed tree.

## Tests

- Python, against the facades as a technician holding only the Technician group: jobs
  and their visibility, timers, parts and the catalogue, inspections, timesheets and
  breaks, messages with the office both ways and their routing, the takeover from
  `shopfloor_repair`.
- In Chrome (`tests/test_browser.py`), on the built app: open a job from My Jobs, start
  and stop a timer, use parts, read the office's message and reply, grade and complete
  an inspection, delete a timesheet entry; each checked in the database. Skipped until
  the app is built.
- Vitest, in `frontend/`: time handling, the timesheet day model and its breaks, the
  scanner's keyboard-wedge timing, photo sizing, the job filter.

To try it by hand, [`tools/seed_demo.py`](tools/seed_demo.py) seeds a technician (login
and password `tina`), three jobs and a checklist into a throwaway database.
