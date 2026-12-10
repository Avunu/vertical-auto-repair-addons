# Copyright 2026 Avunu LLC (avu.nu)
# License AGPL-3.0 or later (https://www.gnu.org/licenses/agpl.html).

from odoo import fields, models


class ProductTemplate(models.Model):
    _inherit = "product.template"

    tech_to_review = fields.Boolean(
        string="To Review",
        copy=False,
        index=True,
        help="A technician created this part from the technician app because "
        "it wasn't in the catalog. It is on the job at no price until the "
        "office reviews it: set its price, cost and vendor, then Mark Reviewed.",
    )
    tech_created_uid = fields.Many2one(
        "res.users",
        string="Added by Technician",
        copy=False,
        readonly=True,
    )

    def action_tech_mark_reviewed(self):
        """Take the parts off the review list, and price the quotes that
        carry them at no price yet (a quote line keeps the price it had when
        the technician added the part)."""
        self.tech_to_review = False
        lines = self.env["sale.order.line"].search(
            [
                ("product_id.product_tmpl_id", "in", self.ids),
                ("state", "in", ("draft", "sent")),
                ("price_unit", "=", 0),
                ("qty_invoiced", "=", 0),
            ]
        )
        # A warranty repair's parts are at no price on purpose.
        lines = lines.filtered(
            lambda line: not any(line.move_ids.repair_id.mapped("under_warranty"))
        )
        lines.with_context(force_price_recomputation=True)._compute_price_unit()
        return True
