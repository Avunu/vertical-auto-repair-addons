# Copyright 2026 Avunu LLC (avu.nu)
# License AGPL-3.0 or later (https://www.gnu.org/licenses/agpl.html).

import base64
import binascii
from collections import Counter

from markupsafe import Markup, escape

from odoo import _, models
from odoo.exceptions import UserError
from odoo.tools import formataddr

from odoo.addons.repair_tech_api.facade import aware, facade

from ..schemas import (
    Conversation,
    Inbox,
    JobDetail,
    MessageFile,
    Note,
    Photo,
    PushKeys,
    ShopMessage,
    Thread,
)
from .repair_tech_app import _job_label, plaintext
from .tech_inspections import ImageData

THREAD_LIMIT = 200
INBOX_LIMIT = 50


# One facade model, split by screen across files on purpose.
class RepairTechApp(models.AbstractModel):
    """A job's conversation between the shop and the office.

    Both sides are internal notes on the repair order, so they never reach
    the customer. A technician's goes to the office (see
    ``repair.order._shop_office_partners``); a note the office logs goes to
    the job's technicians (``repair.order.message_post``). Each lands in the
    recipient's Inbox whatever their email preference
    (``repair.order._notify_get_recipients``), with a push to their registered
    devices; unread is Odoo's own: an Inbox notification not yet read.

    A technician's message also goes at the bottom of the order's Repair
    Notes, which the office edits and which print on the repair order.
    """

    _inherit = "repair.tech.app"  # pylint: disable=consider-merging-classes-inherited

    # ------------------------------------------------------------------
    # The conversation
    # ------------------------------------------------------------------

    @facade
    def messages(self, repair_id: int) -> Thread:
        """A job's conversation, the latest 200 messages, oldest first."""
        repair = self._get_job(repair_id)
        messages = self.env["mail.message"].search(
            repair._shop_message_domain(), order="id desc", limit=THREAD_LIMIT
        )
        return self._thread(repair, messages.sorted("id"))

    @facade
    def post_message(
        self,
        repair_id: int,
        body: Note = "",
        photos: list[ImageData] | None = None,
    ) -> Thread:
        """Send the office a message on a job, with photos (base64, bare or
        as ``data:`` URLs, downscaled by the app first)."""
        repair = self._get_job(repair_id)
        self._post_shop_message(repair, body, photos or [])
        return self.messages(repair_id=repair.id)

    @facade
    def add_note(self, repair_id: int, note: Note) -> JobDetail:
        """Send the office a message on a job (the timer tray's note). Like
        every message from the shop, it goes in the Repair Notes too."""
        repair = self._get_job(repair_id)
        self._post_shop_message(repair, note, [])
        return self._job_detail(repair)

    @facade
    def mark_read(self, repair_id: int) -> Thread:
        """Mark the job's messages to the current user read."""
        repair = self._get_job(repair_id)
        self.env["mail.message"].search(
            repair._shop_message_domain()
        ).set_message_done()
        return self.messages(repair_id=repair.id)

    @facade
    def inbox(self) -> Inbox:
        """The conversations of the technician's jobs and of every job they
        have messages on, the most recent first."""
        Repair = self.env["repair.order"]
        unread = self._unread_counts()
        mine = Repair.search([("technician_id", "=", self.env.uid)])
        partner = self.env.user.partner_id
        written = self.env["mail.message"].search(
            [
                ("model", "=", "repair.order"),
                ("author_id", "=", partner.id),
                ("message_type", "=", "comment"),
            ]
        )
        received = (
            self.env["mail.notification"]
            .sudo()
            .search(
                [
                    ("res_partner_id", "=", partner.id),
                    ("mail_message_id.model", "=", "repair.order"),
                ]
            )
            .mail_message_id
        )
        ids = (
            set(mine.ids)
            | set(written.mapped("res_id"))
            | set(received.mapped("res_id"))
        )
        # Through search: only the orders the technician may read.
        repairs = Repair.search([("id", "in", list(ids))])
        last = {}
        for message in self.env["mail.message"].search(
            repairs._shop_message_domain(), order="id desc"
        ):
            last.setdefault(message.res_id, message)
        conversations = [
            Conversation(
                job_id=repair.id,
                job_name=repair.name,
                job_label=_job_label(repair),
                last=self._shop_message(last[repair.id], unread),
                unread=unread.get(repair.id, 0),
            )
            for repair in repairs
            if repair.id in last
        ]
        conversations.sort(key=lambda c: c.last.id, reverse=True)
        return Inbox(
            unread=sum(unread.values()), conversations=conversations[:INBOX_LIMIT]
        )

    # ------------------------------------------------------------------
    # Push notifications
    # ------------------------------------------------------------------

    @facade
    def push_key(self) -> str:
        """The server's VAPID public key, to subscribe to push with."""
        return self.env["mail.push.device"].sudo().get_web_push_vapid_public_key()

    @facade
    def register_push(
        self, endpoint: str, keys: PushKeys, vapid_public_key: str
    ) -> bool:
        """Register this device for the current user's notifications: Odoo
        pushes every message sent to them to it."""
        self.env["mail.push.device"].sudo().register_devices(
            endpoint=endpoint,
            keys=keys.model_dump(),
            vapid_public_key=vapid_public_key,
        )
        return True

    @facade
    def unregister_push(self, endpoint: str) -> bool:
        """Stop pushing to this device."""
        device = (
            self.env["mail.push.device"]
            .sudo()
            .search(
                [
                    ("endpoint", "=", endpoint),
                    ("partner_id", "=", self.env.user.partner_id.id),
                ]
            )
        )
        device.unlink()
        return True

    # ------------------------------------------------------------------
    # Helpers
    # ------------------------------------------------------------------

    def _post_shop_message(self, repair, text, photos):
        text = (text or "").strip()
        if not text and not photos:
            raise UserError(_("The message is empty."))
        attachments = []
        for index, image in enumerate(photos, start=1):
            payload = image.partition(",")[2] if image.startswith("data:") else image
            try:
                attachments.append(
                    (
                        f"photo-{index}.jpg",
                        base64.b64decode(payload, validate=True),
                    )
                )
            except (binascii.Error, ValueError) as err:
                raise UserError(
                    _("A photo didn't arrive whole. Take it again.")
                ) from err
        user = self.env.user
        office = repair._shop_office_partners() - user.partner_id
        # message_post refuses an author without an email address, which must
        # not stop a technician writing: fall back to the company's, then to
        # the server's default sender, under the technician's name.
        default_from = self.env["ir.mail_server"].sudo()._get_default_from_address()
        self._append_repair_note(repair, text, len(attachments))
        message = repair.message_post(
            body=escape(text).replace("\n", Markup("<br/>")),
            message_type="comment",
            subtype_xmlid="mail.mt_note",
            partner_ids=office.ids,
            attachments=attachments,
            email_from=user.email_formatted
            or repair.company_id.email_formatted
            or formataddr((user.name, default_from or "noreply@localhost")),
            # A message saved on the device keeps the time it was written.
            date=self._now(),
        )
        # Last: what an automation rule on this field reads (the notes, the
        # conversation) is all there.
        repair.sudo().shop_last_message_id = message
        return message

    def _append_repair_note(self, repair, text, photo_count):
        """Every message from the shop also goes at the bottom of the order's
        Repair Notes, without its author and time (the conversation has them):
        the office edits the notes there, and they print on the repair order."""
        lines = [escape(text).replace("\n", Markup("<br/>"))] if text else []
        if photo_count:
            lines.append(
                Markup("<em>%s</em>")
                % (
                    _("(1 photo, in the conversation)")
                    if photo_count == 1
                    else _("(%s photos, in the conversation)", photo_count)
                )
            )
        note = Markup("<p>%s</p>") % Markup("<br/>").join(lines)
        # sudo: a technician who may message a job may add to its notes,
        # whatever their rights on the order's other fields.
        repair = repair.sudo()
        repair.internal_notes = (repair.internal_notes or Markup("")) + note

    def _unread_counts(self, repairs=None):
        """{repair id: messages to the current user not yet read}, over the
        shop's conversations."""
        domain = [
            ("res_partner_id", "=", self.env.user.partner_id.id),
            ("is_read", "=", False),
            ("mail_message_id.model", "=", "repair.order"),
            ("mail_message_id.message_type", "=", "comment"),
            (
                "mail_message_id.subtype_id",
                "in",
                self.env["repair.order"]._shop_subtype_ids(),
            ),
        ]
        if repairs is not None:
            domain.append(("mail_message_id.res_id", "in", repairs.ids))
        notifications = self.env["mail.notification"].sudo().search(domain)
        return Counter(notifications.mail_message_id.mapped("res_id"))

    def _thread(self, repair, messages):
        unread = self._unread_counts(repair)
        return Thread(
            job_id=repair.id,
            job_name=repair.name,
            job_label=_job_label(repair),
            messages=[self._shop_message(message, unread) for message in messages],
        )

    def _shop_message(self, message, unread):
        partner = self.env.user.partner_id
        author_users = message.author_id.user_ids
        Repair = self.env["repair.order"]
        from_office = not any(Repair._shop_is_technician(u) for u in author_users)
        is_unread = bool(unread) and bool(
            self.env["mail.notification"]
            .sudo()
            .search_count(
                [
                    ("mail_message_id", "=", message.id),
                    ("res_partner_id", "=", partner.id),
                    ("is_read", "=", False),
                ],
                limit=1,
            )
        )
        attachments = message.attachment_ids
        images = attachments.filtered(lambda a: (a.mimetype or "").startswith("image/"))
        return ShopMessage(
            id=message.id,
            author=message.author_id.name or message.email_from or "",
            mine=message.author_id == partner,
            from_office=from_office,
            date=aware(message.date),
            body=plaintext(message.body),
            photos=[
                Photo(
                    id=image.id,
                    name=image.name or "",
                    url=f"/web/image/{image.id}/512x512",
                    full_url=f"/web/image/{image.id}",
                )
                for image in images
            ],
            files=[
                MessageFile(
                    id=attachment.id,
                    name=attachment.name or "",
                    url=f"/web/content/{attachment.id}?download=true",
                )
                for attachment in attachments - images
            ],
            unread=is_unread,
        )
