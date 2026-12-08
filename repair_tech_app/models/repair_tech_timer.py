# Copyright 2026 Avunu LLC (avu.nu)
# License AGPL-3.0 or later (https://www.gnu.org/licenses/agpl.html).

from odoo import fields, models


class RepairTechTimer(models.Model):
    """A service in a technician's timer tray: one they are working on,
    running or paused.

    Time itself lives only on ``account.analytic.line``, where a running timer
    is a line without a duration yet. That holds one running timer per
    technician and nothing about the ones they set aside, so this is the rest
    of the tray: a technician pauses brakes to look at the next car's check
    engine light, and brakes stays one tap from resuming. Stopping a timer
    takes it out of the tray; pausing banks its time and keeps it.
    """

    _name = "repair.tech.timer"
    _description = "Technician Timer"
    _order = "last_active desc, id desc"

    user_id = fields.Many2one(
        "res.users",
        required=True,
        index=True,
        ondelete="cascade",
        default=lambda self: self.env.user,
    )
    repair_service_id = fields.Many2one(
        "repair.service", required=True, index=True, ondelete="cascade"
    )
    repair_order_id = fields.Many2one(
        related="repair_service_id.repair_id", store=True, index=True
    )
    company_id = fields.Many2one(related="repair_order_id.company_id", store=True)
    last_active = fields.Datetime(
        required=True,
        default=fields.Datetime.now,
        help="When it last ran or was opened: the tray lists the latest first.",
    )

    _sql_constraints = [
        (
            "user_service_unique",
            "unique(user_id, repair_service_id)",
            "A service is in a technician's timer tray once.",
        )
    ]
