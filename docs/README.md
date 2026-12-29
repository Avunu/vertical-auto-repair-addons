---
title: "Avunu auto repair vertical"
description:
  "Odoo 18.0 modules for automotive repair shops: digital vehicle inspections and the
  customer's inspection report, estimates built from inspection findings, appointment
  scheduling, the service workflow on the repair order, an iPad-first technician app,
  and the shop's job board."
---

Odoo 18.0 modules for automotive repair shops: digital vehicle inspections and the
customer's inspection report, estimates built from inspection findings, appointment
scheduling, the service workflow on the repair order, an iPad-first technician app, and
the shop's job board. They are built and maintained by [Avunu LLC](https://avunu.net)
and published for anyone to use. Together they form an industry vertical in the spirit
of OCA's `vertical-*` repositories (such as
[OCA/vertical-hotel](https://github.com/OCA/vertical-hotel)), built on Avunu's
[repair](https://github.com/Avunu/repair-addons),
[fleet](https://github.com/Avunu/fleet-addons), and
[EDI](https://github.com/Avunu/edi-addons) addons and on OCA modules.

A repair order's inspections feed both the customer's report and the estimate. The
technician app and the job board are installable web apps in React and TypeScript, over
typed model methods ("facades") that `repair_tech_api` defines and generates the
TypeScript from.

<!-- odoo-nix:begin addons -->

<!-- prettier-ignore-start -->

## Addons

### [Fleet Vehicle Simplify](fleet_vehicle_simplify.md)

`fleet_vehicle_simplify`

Strips the Fleet app down to what an auto repair shop needs. A shop's vehicles belong to
its customers, so the European tax fields, employee driver assignment and the
lease-vehicle workflow don't apply to them.

### [Payroll Hours: Repair Jobs](payroll_hours_repair.md)

`payroll_hours_repair`

In the **Attendances › Payroll Hours** tree, time on a repair job reads as it does in
the technician app: the vehicle (or the customer, without one), the repair order's
number and the service. Other timesheet entries keep their project and task.

### [Repair Purchase Order Match](repair_purchase_order_match.md)

`repair_purchase_order_match`

Links an imported purchase order to its repair order. When the PO number is a repair
order number, it links them automatically; otherwise it asks MuK AI's decision model
which open repair order the purchase order most likely belongs to, and posts a "Confirm
Match" button to both records' chatter - one click links them the same way the **Match
Repair** button does by hand.

### [Repair Service Productivity Reporting](repair_service_productivity.md)

`repair_service_productivity`

Attributes repair order Services-tab time to employees in the Timesheets app's Billable
Time report, and compares it with their attendance. Timesheet lines not linked to a
repair service keep what `sale_timesheet` computes for them.

### [Repair Service Workflow](repair_service_workflow.md)

`repair_service_workflow`

Adds a customer-acceptance workflow, estimated/actual time tracking, and
Confirm/Finalize review wizards to the repair order Services tab.

### [Repair Technician API](repair_tech_api.md)

`repair_tech_api`

What the shop's own frontends are built on: typed model methods ("facades") they call,
the TypeScript generated from them, and the plumbing that makes a frontend an
installable app. It also holds the job board's data. Two frontends use it:
[`repair_tech_app`](../repair_tech_app/), the technician's app, and
[`repair_tech_board`](../repair_tech_board/), the shop's TV board.

### [Repair Technician App](repair_tech_app.md)

`repair_tech_app`

The technician's app, for an iPad on a bay: their jobs, a work timer on each service,
parts and the parts catalogue, digital vehicle inspections with measurements and photos,
their timesheets, and the time clock. It is an installable web app at
**`/repair-tech/app/`**, signed in with the user's ordinary Odoo session.

### [Repair Job Board](repair_tech_board.md)

`repair_tech_board`

The shop's TV: open repair jobs as color-coded cards, one column per technician plus an
Unassigned column. React 19 (with the React Compiler) and TypeScript 7, compiled by Vite
into `static/dist/`, at `/repair-tech/board/`.

### [Shop Demo Data](shop_demo.md)

`shop_demo`

Seeds **USA Demo Company** with a worked repair-shop scenario — enough realistic data to
click through the whole job lifecycle from intake to invoice without typing anything
first.

### [Shop Estimate Builder](shop_estimate.md)

`shop_estimate`

Turns digital-inspection findings into a customer quote where the customer dynamically
approves or declines individual jobs from the portal, and approved jobs populate the
repair order.

### [Shop Digital Vehicle Inspection](shop_inspection.md)

`shop_inspection`

Extends the OCA `fleet_vehicle_inspection` stack into a full digital vehicle inspection
(DVI) tool for a repair shop, linked to repair orders.

### [Shop Inspection Report](shop_inspection_report.md)

`shop_inspection_report`

Customer-facing digital vehicle inspection report for a repair-shop visit, built on
`shop_inspection`.

### [Shop Scheduling](shop_scheduling.md)

`shop_scheduling`

Ties repair orders to `resource_booking` appointments so the shop schedules against the
aggregate availability of every technician, then commits the job to one of them.

<!-- prettier-ignore-end -->

<!-- odoo-nix:end addons -->

## Branches

`18.0` is the default branch and the one pull requests go to. Its code targets Odoo
18.0, the series named in `.odoo-series`. `18.0-release` moves only when a release is
made, and is the branch to install or pin. When a newer Odoo series is maintained, it
gets its own pair of branches (`19.0` and `19.0-release`, …).

## Install

Requires Odoo 18.0 and a PostgreSQL database. Pick the module or modules you want; each
pulls in the modules it depends on (see below), and those must be on your `addons_path`
first. Here that includes other Avunu repositories as well as OCA ones.

With a plain Odoo checkout, clone this repository on its `18.0-release` branch and add
it to the addons path:

```sh
git clone --branch 18.0-release https://github.com/Avunu/vertical-auto-repair-addons.git
odoo-bin --addons-path=odoo/addons,/path/to/vertical-auto-repair-addons,<your other addons paths> \
  -d <database> -i <module> --stop-after-init
```

With [odoo-nix](https://github.com/Avunu/odoo-nix), add the repository from the dev
shell. `odoo module add` accepts an `owner/repo` and a branch, adds it as a submodule,
and the addons path is regenerated from the folders present (run `direnv reload`
afterwards):

```sh
odoo module add Avunu/vertical-auto-repair-addons 18.0-release
```

Add the repositories listed under Dependencies the same way.

Some modules need setting up after install: appointment types and bookable technicians
for `shop_scheduling`, a MuK AI decision model for `repair_purchase_order_match`, and
the Technician group, employees and a timesheet project for the technician app. Their
READMEs give the steps.

## Dependencies

Each module's `__manifest__.py` is the source of truth. Besides Odoo core modules
(`repair`, `fleet`, `hr_fleet`, `portal`, `sale_management`, `sale_timesheet`,
`hr_timesheet`, `hr_attendance`, `purchase_stock`), the modules depend on the following.
Use the `18.0` branch of each OCA repository listed and `18.0-release` of each Avunu
one, and clone the ones your chosen modules need; each Avunu repository's README lists
what its own modules need in turn.

| Module                        | Needs from OCA or others                                                                                                                                                                                                                                                                                                                                                                                                                                                   | Python packages |
| ----------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------- |
| `shop_inspection`             | `fleet_vehicle_inspection` and `fleet_vehicle_inspection_template` ([OCA/fleet](https://github.com/OCA/fleet)), `repair_fleet_vehicle` ([Avunu/repair-addons](https://github.com/Avunu/repair-addons))                                                                                                                                                                                                                                                                     | none            |
| `shop_inspection_report`      | `shop_inspection` (this repository)                                                                                                                                                                                                                                                                                                                                                                                                                                        | none            |
| `shop_estimate`               | `repair_service_so_sync` ([Avunu/repair-addons](https://github.com/Avunu/repair-addons)), `shop_inspection` (this repository)                                                                                                                                                                                                                                                                                                                                              | none            |
| `shop_scheduling`             | `repair_service` and `repair_scheduled_date_calendar_view` ([OCA/repair](https://github.com/OCA/repair)), `resource_booking` ([OCA/calendar](https://github.com/OCA/calendar)), `shop_inspection` (this repository)                                                                                                                                                                                                                                                        | none            |
| `repair_service_workflow`     | `repair_service_so_sync`, `repair_timesheet_time_control` and `repair_purchase_order_parts` ([Avunu/repair-addons](https://github.com/Avunu/repair-addons)), `shop_scheduling` (this repository)                                                                                                                                                                                                                                                                           | none            |
| `repair_service_productivity` | `hr_timesheet_sheet` ([OCA/timesheet](https://github.com/OCA/timesheet)), `repair_service_workflow` (this repository)                                                                                                                                                                                                                                                                                                                                                      | none            |
| `repair_purchase_order_match` | `edi_purchase_oca` ([OCA/edi-framework](https://github.com/OCA/edi-framework)), `queue_job` ([OCA/queue](https://github.com/OCA/queue)), `muk_mcp` and `muk_ai_decision` ([muk-it/odoo-modules](https://github.com/muk-it/odoo-modules)), `repair_purchase_order_parts` and `repair_fleet_vehicle` ([Avunu/repair-addons](https://github.com/Avunu/repair-addons)), `edi_purchase_order_import` ([Avunu/edi-addons](https://github.com/Avunu/edi-addons))                  | none            |
| `repair_tech_api`             | `repair_stage` ([Avunu/repair-addons](https://github.com/Avunu/repair-addons)), `shop_inspection` and `shop_scheduling` (this repository)                                                                                                                                                                                                                                                                                                                                  | `pydantic`      |
| `repair_tech_board`           | `repair_tech_api` (this repository)                                                                                                                                                                                                                                                                                                                                                                                                                                        | none            |
| `repair_tech_app`             | `repair_timesheet_time_control` ([Avunu/repair-addons](https://github.com/Avunu/repair-addons)), `repair_tech_api`, `repair_service_workflow`, `shop_inspection` and `shop_scheduling` (this repository)                                                                                                                                                                                                                                                                   | `pydantic`      |
| `fleet_vehicle_simplify`      | `shop_vehicle_vin` ([Avunu/fleet-addons](https://github.com/Avunu/fleet-addons)), `shop_inspection` (this repository)                                                                                                                                                                                                                                                                                                                                                      | none            |
| `shop_demo`                   | `l10n_us_gaap` ([OCA/l10n-usa](https://github.com/OCA/l10n-usa)), `repair_fleet_vehicle`, `repair_order_template_service`, `repair_service_so_sync` and `repair_timesheet_time_control` ([Avunu/repair-addons](https://github.com/Avunu/repair-addons)), `shop_vehicle_catalog` and `shop_vehicle_vin` ([Avunu/fleet-addons](https://github.com/Avunu/fleet-addons)), `shop_inspection`, `shop_inspection_report`, `shop_estimate` and `shop_scheduling` (this repository) | none            |

`shop_demo` seeds a company named USA Demo Company, which `l10n_us_gaap`'s demo data
creates, and stops with an error if there is none: install it into a database with demo
data.

`shop_inspection` and OCA `repair_quality_control`
([OCA/repair](https://github.com/OCA/repair)) both define `repair.order.inspection_ids`,
for different models; `shop_demo`'s README describes how cancelling a repair order fails
when both are installed.

`repair_tech_app` and `repair_tech_board` are compiled frontends: each has a
`package.json` and a pnpm lockfile, and its `build` script writes `static/dist/`, which
is not committed. odoo-nix builds them into the deployed tree; elsewhere, run
`pnpm install && pnpm run build` in each before installing it.

## Development

The repository carries its own development environment, built by
[odoo-nix](https://github.com/Avunu/odoo-nix) in addons mode. OCB and the repositories
these modules depend on are flake inputs pinned in `flake.lock`, and the Python
environment is locked in `nix/`. You need Nix with flakes, and optionally direnv.

```sh
git clone https://github.com/Avunu/vertical-auto-repair-addons.git && cd vertical-auto-repair-addons
direnv allow                  # or: nix develop --no-pure-eval
devenv up                     # PostgreSQL, Odoo and Mailpit
odoo db provision             # a database with every module here installed
odoo test fleet_vehicle_simplify
```

After `nix flake update`, or when a module gains a `depends` or a Python requirement,
run `odoo project relock` and commit `flake.lock` and `nix/`. A new dependency on
another repository also needs its input and an `externalSources` entry in `flake.nix`.
See odoo-nix's
[A repository of addons](https://github.com/Avunu/odoo-nix/blob/main/docs/scaffolding/addons-repository.md).

## Tests

Odoo runs a module's tests when you install or update it with `--test-enable`. Select a
module's tests with a `--test-tags` filter and use a throwaway database:

```sh
odoo-bin -c odoo.conf -d <testdb> -i <module> \
  --test-enable --test-tags /<module> --stop-after-init
```

Notes:

- `repair_tech_app` and `repair_tech_board` have browser tests that run the built
  frontend in Chrome; they are skipped until it is built (`odoo module build`).
  `repair_tech_app`'s frontend also has its own unit tests: `pnpm test` in the addon.
  Its test products use `RTA-TEST-*` barcodes, because `product.barcode` is unique
  across the database.
- `repair_purchase_order_match`'s tests replace the decision model with a mock, so no
  API key is needed.
- `shop_demo`, `fleet_vehicle_simplify` and `repair_service_productivity` have no
  automated tests.

## Licence

Every module is licensed under the
[GNU Affero General Public License v3.0 or later](LICENSE). The licence of each module
is also stated in its `__manifest__.py` (`AGPL-3`, Odoo's identifier for version 3) and
in its source file headers. No module vendors third-party code.

## Provenance

These modules were first developed in a private Avunu project, as part of Avunu's client
work, and imported here.
