# Copyright 2026 Avunu LLC (avu.nu)
# License AGPL-3.0 or later (https://www.gnu.org/licenses/agpl.html).

from odoo import fields, models


class AccountMove(models.Model):
    _inherit = "account.move"

    repair_order_id = fields.Many2one(
        "repair.order",
        string="Repair Order",
        help="The repair this invoice was made from, without a sales order.",
        readonly=True,
        copy=False,
        index="btree_not_null",
        ondelete="set null",
    )

    def _invoiced_repairs(self):
        """The repairs these invoices bill, directly or by their sales order."""
        invoices = self.sudo().filtered(lambda move: move.move_type == "out_invoice")
        return (
            invoices.repair_order_id
            | invoices.line_ids.sale_line_ids.order_id.repair_order_ids
        )
