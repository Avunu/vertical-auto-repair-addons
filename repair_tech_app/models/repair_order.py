# Copyright 2026 Avunu LLC (avu.nu)
# License AGPL-3.0 or later (https://www.gnu.org/licenses/agpl.html).

from odoo import fields, models

# The two sides of a job's conversation are internal notes on the order: a
# technician's from the app, the office's from the chatter's "Log note" or a
# reply in the Inbox. Notes never reach the customer. The legacy Technician
# Note subtype is read too, for what was written before notes were messages.
SHOP_SUBTYPES = ("mail.mt_note", "repair_tech_app.mt_repair_technician_note")


class RepairOrder(models.Model):
    _inherit = "repair.order"

    shop_last_message_id = fields.Many2one(
        "mail.message",
        string="Last Shop Message",
        help="The last message a technician sent from the app. Set after the "
        "message and the Repair Notes are saved, so an automation rule can act "
        "on it.",
        readonly=True,
        copy=False,
        index="btree_not_null",
        ondelete="set null",
    )

    def _shop_subtype_ids(self):
        return [
            subtype.id
            for subtype in (self.env.ref(xmlid, False) for xmlid in SHOP_SUBTYPES)
            if subtype
        ]

    def _shop_message_domain(self):
        return [
            ("model", "=", "repair.order"),
            ("res_id", "in", self.ids),
            ("message_type", "=", "comment"),
            ("subtype_id", "in", self._shop_subtype_ids()),
        ]

    def _shop_is_technician(self, user):
        return user.has_group("repair_tech_app.group_shop_technician")

    def _shop_office_partners(self):
        """Who a technician's message goes to: everyone who works repair
        orders in Odoo (Inventory / User) and isn't a technician, and the
        order's responsible and service advisor whatever their groups."""
        self.ensure_one()
        Users = self.env["res.users"].sudo()
        office = Users.search(
            [
                ("share", "=", False),
                ("groups_id", "in", self.env.ref("stock.group_stock_user").id),
                (
                    "groups_id",
                    "not in",
                    self.env.ref("repair_tech_app.group_shop_technician").id,
                ),
            ]
        )
        office |= (self.user_id | self.service_advisor_id).filtered("active")
        return office.partner_id

    def _shop_technician_partners(self):
        """Who an office note goes to: the order's technician, and every
        technician who has written in its conversation."""
        self.ensure_one()
        messages = self.env["mail.message"].sudo().search(self._shop_message_domain())
        writers = messages.author_id.user_ids.filtered(
            lambda user: user.active and self._shop_is_technician(user)
        )
        return (self.technician_id.filtered("active") | writers).partner_id

    def message_post(self, **kwargs):
        """An internal note the office logs on an order reaches its
        technicians: in the app, with a push to their devices. Customers are
        never added; "Send message" is left as it is."""
        if len(self) == 1 and self._shop_is_office_note(kwargs):
            technicians = self._shop_technician_partners() - self.env.user.partner_id
            if technicians:
                kwargs["partner_ids"] = list(
                    set(kwargs.get("partner_ids") or []) | set(technicians.ids)
                )
        return super().message_post(**kwargs)

    def _notify_get_recipients(self, message, msg_vals=False, **kwargs):
        """A shop message reaches every internal user in Odoo, never by
        email: it lands in their Inbox (and as a push), stays unread until
        they read it, and the conversation reads like a chat instead of a
        stream of emails. Their preference holds for everything else."""
        recipients = super()._notify_get_recipients(message, msg_vals, **kwargs)
        message_sudo = message.sudo()
        message_type = (msg_vals or {}).get("message_type") or message_sudo.message_type
        subtype_id = (msg_vals or {}).get("subtype_id") or message_sudo.subtype_id.id
        if message_type == "comment" and subtype_id in self._shop_subtype_ids():
            for recipient in recipients:
                if (
                    recipient.get("type") == "user"
                    and not recipient.get("ushare")
                    and recipient.get("notif") == "email"
                ):
                    recipient["notif"] = "inbox"
        return recipients

    def _shop_is_office_note(self, kwargs):
        if kwargs.get("message_type", "notification") != "comment":
            return False
        user = self.env.user
        if user.share or self._shop_is_technician(user):
            return False
        note = self.env.ref("mail.mt_note")
        subtype_id = kwargs.get("subtype_id")
        if subtype_id:
            return subtype_id == note.id
        return kwargs.get("subtype_xmlid") in ("mail.mt_note", "mt_note")
