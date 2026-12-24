# Copyright 2026 Avunu LLC (avu.nu)
# License AGPL-3.0 or later (https://www.gnu.org/licenses/agpl.html).

from odoo import Command, _, api, fields, models
from odoo.exceptions import UserError


class RepairOrder(models.Model):
    _inherit = "repair.order"

    sale_order_state = fields.Selection(
        related="sale_order_id.state", string="Sale Order Status"
    )
    direct_invoice_ids = fields.One2many(
        "account.move", "repair_order_id", string="Invoices Without a Sales Order"
    )
    invoice_ids = fields.Many2many(
        "account.move",
        string="Invoices",
        compute="_compute_invoice_ids",
        compute_sudo=True,
        help="The customer invoices of this repair, made from it directly or from "
        "its sales order. Cancelled ones are left out.",
    )
    invoice_count = fields.Integer(compute="_compute_invoice_ids", compute_sudo=True)
    has_billable_items = fields.Boolean(
        compute="_compute_has_billable_items",
        compute_sudo=True,
        help="Whether an invoice of this repair would have any lines: from its "
        "sales order if it has one, else from its accepted services and its parts.",
    )

    @api.depends(
        "direct_invoice_ids.state",
        "sale_order_id.order_line.invoice_lines.parent_state",
    )
    def _compute_invoice_ids(self):
        for repair in self:
            invoices = (
                repair.direct_invoice_ids
                | repair.sale_order_id.order_line.invoice_lines.move_id
            ).filtered(lambda m: m.move_type == "out_invoice" and m.state != "cancel")
            repair.invoice_ids = invoices
            repair.invoice_count = len(invoices)

    @api.depends(
        "state",
        "repair_service_ids.accepted",
        "repair_service_ids.product_uom_qty",
        "move_ids.repair_line_type",
        "move_ids.state",
        "move_ids.product_uom_qty",
        "move_ids.quantity",
        "sale_order_id.state",
        "sale_order_id.order_line.display_type",
        "sale_order_id.order_line.product_uom_qty",
    )
    def _compute_has_billable_items(self):
        for repair in self:
            order = repair.sale_order_id
            if order and order.state != "cancel":
                repair.has_billable_items = any(
                    not line.display_type and line.product_uom_qty
                    for line in order.order_line
                )
            else:
                repair.has_billable_items = bool(
                    repair._billable_services() or repair._billable_parts()
                )

    def _billable_services(self):
        return self.repair_service_ids.filtered(
            lambda service: service.accepted and service.product_uom_qty
        )

    def _billable_parts(self):
        """The parts added, in the quantity _prepare_repair_so_line_vals bills:
        the planned one until the repair is done, then the one used."""
        return self.move_ids.filtered(
            lambda move: move.repair_line_type == "add"
            and move.state != "cancel"
            and (
                move.quantity
                if move.repair_id.state == "done"
                else move.product_uom_qty
            )
        )

    def action_create_sale_order(self):
        for repair in self:
            if repair.invoice_ids:
                raise UserError(_("%s is invoiced already.", repair.name))
        action = super().action_create_sale_order()
        # Unaccepted services never got a sale.order.line (see
        # RepairService._create_repair_sale_order_line); archive them now
        # rather than leaving them on the Services tab as dead weight.
        # Archived, not unlinked, so they stay recoverable/auditable.
        self._archive_unaccepted_services()
        return action

    def _archive_unaccepted_services(self):
        self.repair_service_ids.filtered(lambda s: not s.accepted).write(
            {"active": False}
        )

    def action_create_invoice(self):
        """Bill the repair: a draft invoice of its accepted services and its
        parts, with no sales order. A repair that has a sales order is invoiced
        from that, so that the order knows it is; its quotation is confirmed
        first.
        """
        self.ensure_one()
        if self.invoice_ids:
            return self.action_view_invoices()
        order = self.sale_order_id
        if order and order.state != "cancel":
            if order.state in ("draft", "sent"):
                order.action_confirm()
            order._create_invoices()
        else:
            self._create_direct_invoice()
        return self.action_view_invoices()

    def _create_direct_invoice(self):
        self.ensure_one()
        if not self.partner_id:
            raise UserError(_("Set a customer on %s to invoice it.", self.name))
        Move = self.env["account.move"]
        if not Move.has_access("create"):
            # As for a sales order: who may write it may invoice it.
            self.check_access("write")
            Move = Move.sudo()
        vals = self._prepare_direct_invoice()
        if not vals["invoice_line_ids"]:
            raise UserError(
                _("%s has no accepted services and no parts to invoice.", self.name)
            )
        invoice = Move.with_company(self.company_id).create(vals)
        self._archive_unaccepted_services()
        invoice.message_post_with_source(
            "mail.message_origin_link",
            render_values={"self": invoice, "origin": self},
            subtype_xmlid="mail.mt_note",
        )
        return invoice

    def _prepare_direct_invoice(self):
        """The invoice's values. Its lines come from the values the sales order's
        would, so both bill the same quantities at the same prices."""
        self.ensure_one()
        vals = {
            "move_type": "out_invoice",
            "partner_id": self.partner_id.address_get(["invoice"])["invoice"],
            "partner_shipping_id": self.partner_id.address_get(["delivery"])[
                "delivery"
            ],
            "company_id": self.company_id.id,
            "invoice_user_id": self.env.user.id,
            "invoice_origin": self.name,
            "repair_order_id": self.id,
            "vehicle_id": self.vehicle_id.id,
        }
        line_vals = [
            service._prepare_sale_order_line_vals(service.product_uom_qty)
            for service in self._billable_services()
        ] + [move._prepare_repair_so_line_vals() for move in self._billable_parts()]
        vals["invoice_line_ids"] = [
            Command.create(
                {
                    "product_id": line["product_id"],
                    "quantity": line["product_uom_qty"],
                    "product_uom_id": line["product_uom"],
                    **{key: line[key] for key in ("name", "price_unit") if key in line},
                }
            )
            for line in line_vals
        ]
        return vals

    def action_view_invoices(self):
        self.ensure_one()
        action = {
            "type": "ir.actions.act_window",
            "name": _("Invoices"),
            "res_model": "account.move",
            "context": {"default_move_type": "out_invoice", "create": False},
        }
        if len(self.invoice_ids) == 1:
            return {**action, "view_mode": "form", "res_id": self.invoice_ids.id}
        return {
            **action,
            "view_mode": "list,form",
            "domain": [("id", "in", self.invoice_ids.ids)],
        }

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
