# Copyright 2026 Avunu LLC (avu.nu)
# License AGPL-3.0 or later (https://www.gnu.org/licenses/agpl.html).

from odoo import api, models

from odoo.addons.repair_tech_app.models.repair_tech_app import (
    _job_label,
    _service_name,
)


class HrAttendance(models.Model):
    _inherit = "hr.attendance"

    @api.model
    def _payroll_entry_label(self, line):
        repair = line.repair_order_id
        if not repair:
            return super()._payroll_entry_label(line)
        parts = [_job_label(repair), repair.name]
        if line.repair_service_id:
            parts.append(_service_name(line.repair_service_id))
        # A job without a vehicle or customer is already called by its number.
        return " · ".join(dict.fromkeys(part for part in parts if part))
