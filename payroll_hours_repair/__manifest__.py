# Copyright 2026 Avunu LLC (avu.nu)
# License AGPL-3.0 or later (https://www.gnu.org/licenses/agpl.html).
{
    "name": "Payroll Hours: Repair Jobs",
    "summary": "Names repair jobs in the Payroll Hours tree as the technician app "
    "does: the vehicle, the repair order and the service",
    "version": "18.0.1.0.0",
    "category": "Inventory/Repair",
    "author": "Avunu LLC",
    "website": "https://github.com/Avunu/vertical-auto-repair-addons",
    "license": "AGPL-3",
    "depends": [
        "payroll_hours_timesheet",
        # what the technicians call a job and a service
        "repair_tech_app",
    ],
    "installable": True,
    "auto_install": True,
}
