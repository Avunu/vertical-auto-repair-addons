<!-- odoo-nix:begin header -->

<div align="center">

<img src="fleet_vehicle_simplify/static/description/icon.svg" width="80" alt="">

# Avunu auto repair vertical

Odoo for automotive repair shops: inspections, estimates, scheduling and a technician app

[![CI](https://github.com/Avunu/vertical-auto-repair-addons/actions/workflows/ci.yml/badge.svg?branch=18.0)](https://github.com/Avunu/vertical-auto-repair-addons/actions/workflows/ci.yml)
[![License: AGPL-3](https://img.shields.io/badge/license-AGPL--3-blue)](LICENSE)
[![Odoo 18.0](https://img.shields.io/badge/Odoo-18.0-blue)](https://github.com/odoo/odoo/tree/18.0)
[![Documentation](https://img.shields.io/badge/docs-docs.avunu.net-blue)](https://docs.avunu.net/vertical-auto-repair-addons/)

</div>

<!-- odoo-nix:end header -->

## Overview

Together these addons turn Odoo into a shop management system. They build on Avunu's [repair](https://github.com/Avunu/repair-addons), [fleet](https://github.com/Avunu/fleet-addons) and [EDI](https://github.com/Avunu/edi-addons) addons and on OCA modules.

<!-- odoo-nix:begin addons -->

## Addons

### [Fleet Vehicle Simplify](fleet_vehicle_simplify/README.md)

`fleet_vehicle_simplify`

Strips the Fleet app down to what an auto repair shop needs. A shop's vehicles belong to
its customers, so the European tax fields, employee driver assignment and the
lease-vehicle workflow don't apply to them.

### [Payroll Hours: Repair Jobs](payroll_hours_repair/README.md)

`payroll_hours_repair`

In the **Attendances › Payroll Hours** tree, time on a repair job reads as it does in
the technician app: the vehicle (or the customer, without one), the repair order's
number and the service. Other timesheet entries keep their project and task.

### [Repair Purchase Order Match](repair_purchase_order_match/README.md)

`repair_purchase_order_match`

Links an imported purchase order to its repair order. When the PO number is a repair
order number, it links them automatically; otherwise it asks MuK AI's decision model
which open repair order the purchase order most likely belongs to, and posts a "Confirm
Match" button to both records' chatter - one click links them the same way the **Match
Repair** button does by hand.

### [Repair Service Productivity Reporting](repair_service_productivity/README.md)

`repair_service_productivity`

Attributes repair order Services-tab time to employees in the Timesheets app's Billable
Time report, and compares it with their attendance. Timesheet lines not linked to a
repair service keep what `sale_timesheet` computes for them.

### [Repair Service Workflow](repair_service_workflow/README.md)

`repair_service_workflow`

Adds a customer-acceptance workflow, estimated/actual time tracking, and
Confirm/Finalize review wizards to the repair order Services tab.

### [Repair Technician API](repair_tech_api/README.md)

`repair_tech_api`

What the shop's own frontends are built on: typed model methods ("facades") they call,
the TypeScript generated from them, and the plumbing that makes a frontend an
installable app. It also holds the job board's data. Two frontends use it:
[`repair_tech_app`](repair_tech_app/), the technician's app, and
[`repair_tech_board`](repair_tech_board/), the shop's TV board.

### [Repair Technician App](repair_tech_app/README.md)

`repair_tech_app`

The technician's app, for an iPad on a bay: their jobs, a work timer on each service,
parts and the parts catalogue, digital vehicle inspections with measurements and photos,
their timesheets, and the time clock. It is an installable web app at
**`/repair-tech/app/`**, signed in with the user's ordinary Odoo session.

### [Repair Job Board](repair_tech_board/README.md)

`repair_tech_board`

The shop's TV: open repair jobs as color-coded cards, one column per technician plus an
Unassigned column. React 19 (with the React Compiler) and TypeScript 7, compiled by Vite
into `static/dist/`, at `/repair-tech/board/`.

### [Shop Demo Data](shop_demo/README.md)

`shop_demo`

Seeds **USA Demo Company** with a worked repair-shop scenario — enough realistic data to
click through the whole job lifecycle from intake to invoice without typing anything
first.

### [Shop Estimate Builder](shop_estimate/README.md)

`shop_estimate`

Turns digital-inspection findings into a customer quote where the customer dynamically
approves or declines individual jobs from the portal, and approved jobs populate the
repair order.

### [Shop Digital Vehicle Inspection](shop_inspection/README.md)

`shop_inspection`

Extends the OCA `fleet_vehicle_inspection` stack into a full digital vehicle inspection
(DVI) tool for a repair shop, linked to repair orders.

### [Shop Inspection Report](shop_inspection_report/README.md)

`shop_inspection_report`

Customer-facing digital vehicle inspection report for a repair-shop visit, built on
`shop_inspection`.

### [Shop Scheduling](shop_scheduling/README.md)

`shop_scheduling`

Ties repair orders to `resource_booking` appointments so the shop schedules against the
aggregate availability of every technician, then commits the job to one of them.

<!-- odoo-nix:end addons -->

<!-- odoo-nix:begin installation -->

## Installation

In a project built with [odoo-nix](https://github.com/Avunu/odoo-nix):

```sh
odoo module add Avunu/vertical-auto-repair-addons 18.0-release
```

Anywhere else, clone the repository and add it to your `addons_path`:

```sh
git clone --branch 18.0-release https://github.com/Avunu/vertical-auto-repair-addons.git
```

Each addon is also a zip and a wheel on the [releases page](https://github.com/Avunu/vertical-auto-repair-addons/releases).

The addons build on others from [Avunu/edi-addons](https://github.com/Avunu/edi-addons), [Avunu/fleet-addons](https://github.com/Avunu/fleet-addons), [Avunu/payroll-addons](https://github.com/Avunu/payroll-addons), [Avunu/repair-addons](https://github.com/Avunu/repair-addons), [Avunu/shopfloor-app-addons](https://github.com/Avunu/shopfloor-app-addons), [Avunu/web-addons](https://github.com/Avunu/web-addons), [muk-it/odoo-modules](https://github.com/muk-it/odoo-modules), [OCA/calendar](https://github.com/OCA/calendar), [OCA/connector](https://github.com/OCA/connector), [OCA/edi](https://github.com/OCA/edi), [OCA/edi-framework](https://github.com/OCA/edi-framework), [OCA/fleet](https://github.com/OCA/fleet), [OCA/l10n-usa](https://github.com/OCA/l10n-usa), [OCA/project](https://github.com/OCA/project), [OCA/queue](https://github.com/OCA/queue), [OCA/repair](https://github.com/OCA/repair), [OCA/rest-framework](https://github.com/OCA/rest-framework), [OCA/server-auth](https://github.com/OCA/server-auth), [OCA/server-env](https://github.com/OCA/server-env), [OCA/server-tools](https://github.com/OCA/server-tools), [OCA/shopfloor-app](https://github.com/OCA/shopfloor-app), [OCA/timesheet](https://github.com/OCA/timesheet), [OCA/web](https://github.com/OCA/web) and [OCA/web-api](https://github.com/OCA/web-api). Each addon's `__manifest__.py` lists what it needs.

<!-- odoo-nix:end installation -->

<!-- odoo-nix:begin support -->

## Support

- Documentation: [docs.avunu.net/vertical-auto-repair-addons/](https://docs.avunu.net/vertical-auto-repair-addons/)
- Bug reports and questions: [GitHub issues](https://github.com/Avunu/vertical-auto-repair-addons/issues)
- E-mail: <mail@avu.nu>

<!-- odoo-nix:end support -->

<!-- odoo-nix:begin development -->

## Development

```sh
direnv allow         # or: nix develop --no-pure-eval
devenv up            # PostgreSQL, Odoo and Mailpit
odoo db provision    # a database with every addon here installed
odoo test fleet_vehicle_simplify
```

Pull requests go to `18.0`. The managed files, checks and release flow are described in the [standards documentation](https://docs.avunu.net/odoo-nix/docs/standards/).

<!-- odoo-nix:end development -->

<!-- odoo-nix:begin license -->

## License

AGPL-3, Copyright (c) Avunu LLC → [LICENSE](LICENSE)

<!-- odoo-nix:end license -->
