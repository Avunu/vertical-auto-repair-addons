# Copyright 2026 Avunu LLC (avu.nu)
# License AGPL-3.0 or later (https://www.gnu.org/licenses/agpl.html).

from odoo import _, fields, models


class RepairOrder(models.Model):
    _inherit = "repair.order"

    sale_order_state = fields.Selection(
        related="sale_order_id.state", string="Sale Order Status"
    )

    def action_create_sale_order(self):
        action = super().action_create_sale_order()
        # Unaccepted services never got a sale.order.line (see
        # RepairService._create_repair_sale_order_line); archive them now
        # rather than leaving them on the Services tab as dead weight.
        # Archived, not unlinked, so they stay recoverable/auditable.
        self.repair_service_ids.filtered(lambda s: not s.accepted).write(
            {"active": False}
        )
        return action

    def action_create_invoice(self):
        """Bill the repair without a quotation first: create its sale order (or
        take the quotation it already has) and confirm it.
        """
        self.ensure_one()
        if not self.sale_order_id:
            self.action_create_sale_order()
        order = self.sale_order_id
        if order.state in ("draft", "sent"):
            order.action_confirm()
        return self.action_view_sale_order()

    def action_validate(self):
        self.ensure_one()
        if self.state != "draft" or self.env.context.get("skip_service_confirm_wizard"):
            return super().action_validate()
        return {
            "type": "ir.actions.act_window",
            "name": _("Confirm Repair"),
            "res_model": "repair.service.confirm.wizard",
            "view_mode": "form",
            "target": "new",
            "context": {
                "default_repair_id": self.id,
                "active_model": "repair.order",
                "active_id": self.id,
            },
        }

    def action_repair_end(self):
        if self.env.context.get("skip_service_finalize_wizard"):
            return super().action_repair_end()
        if self.filtered(lambda repair: repair.state != "under_repair"):
            # Not the happy path: let core raise its own descriptive error
            # instead of duplicating that check here.
            return super().action_repair_end()
        self.ensure_one()
        return {
            "type": "ir.actions.act_window",
            "name": _("Finalize Repair"),
            "res_model": "repair.service.finalize.wizard",
            "view_mode": "form",
            "target": "new",
            "context": {
                "default_repair_id": self.id,
                "active_model": "repair.order",
                "active_id": self.id,
            },
        }
