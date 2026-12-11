# Copyright 2026 Avunu LLC (avu.nu)
# License AGPL-3.0 or later (https://www.gnu.org/licenses/agpl.html).

import base64
import io
from datetime import datetime
from unittest.mock import patch

from PIL import Image

from odoo.exceptions import UserError
from odoo.tests import tagged

from .common import TechCase


def pixel():
    """A 1x1 PNG, base64."""
    buffer = io.BytesIO()
    Image.new("RGB", (1, 1)).save(buffer, format="PNG")
    return base64.b64encode(buffer.getvalue()).decode()


@tagged("post_install", "-at_install")
class TestMessages(TechCase):
    @classmethod
    def setUpClass(cls):
        super().setUpClass()
        cls.office = (
            cls.env["res.users"]
            .with_context(no_reset_password=True)
            .create(
                {
                    "name": "Brian Office",
                    "login": "brian.office",
                    "email": "brian@example.com",
                    "groups_id": [
                        (
                            6,
                            0,
                            [
                                cls.env.ref("base.group_user").id,
                                cls.env.ref("stock.group_stock_user").id,
                            ],
                        )
                    ],
                }
            )
        )

    def notified(self, message):
        return message.sudo().notification_ids.res_partner_id

    def office_note(self, body, repair=None):
        return (
            (repair or self.repair)
            .with_user(self.office)
            .message_post(
                body=body, message_type="comment", subtype_xmlid="mail.mt_note"
            )
        )

    # -- the shop to the office ----------------------------------------------

    def test_a_message_goes_to_the_office(self):
        thread = self.app.post_message(
            repair_id=self.repair.id, body="Need pads\nfront"
        )
        message = self.repair.message_ids[:1]
        self.assertEqual(message.subtype_id, self.env.ref("mail.mt_note"))
        self.assertIn(self.office.partner_id, self.notified(message))
        self.assertNotIn(self.technician.partner_id, self.notified(message))
        self.assertNotIn(self.customer, self.notified(message), "never the customer")
        (last,) = thread["messages"]
        self.assertEqual(last["body"], "Need pads\nfront", "lines are kept")
        self.assertTrue(last["mine"])
        self.assertFalse(last["from_office"])
        self.assertIn("Need pads<br>front", self.repair.internal_notes)

    def test_in_the_inbox_not_by_email(self):
        """Whatever the office user's preference: a chat, not emails."""
        self.office.notification_type = "email"
        self.app.post_message(repair_id=self.repair.id, body="Need a hand")
        notification = (
            self.repair.message_ids[:1]
            .sudo()
            .notification_ids.filtered(
                lambda n: n.res_partner_id == self.office.partner_id
            )
        )
        self.assertEqual(notification.notification_type, "inbox")
        self.assertFalse(notification.is_read)
        self.assertIn(
            self.repair,
            self.env["repair.order"]
            .with_user(self.office)
            .search([("message_needaction", "=", True)]),
            "on the office's Shop Messages list",
        )

    def test_the_responsible_hears_whatever_their_groups(self):
        other = self._make_technician("Lead Tech", "lead.tech")
        self.repair.user_id = other
        self.app.post_message(repair_id=self.repair.id, body="Done with brakes")
        self.assertIn(other.partner_id, self.notified(self.repair.message_ids[:1]))

    def test_the_timer_trays_note_is_a_message(self):
        job = self.app.add_note(
            repair_id=self.repair.id, note="Paused: waiting on pads"
        )
        self.assertEqual(job["id"], self.repair.id)
        self.assertIn(
            self.office.partner_id, self.notified(self.repair.message_ids[:1])
        )

    # -- the Repair Notes -----------------------------------------------------

    def test_every_message_goes_at_the_bottom_of_the_repair_notes(self):
        """The office's own notes (edited or not) stay; each message from the
        shop goes below them, under who wrote it and when."""
        self.repair.internal_notes = "<p>Customer waiting</p>"
        start = datetime(2026, 12, 11, 14, 5)
        with patch.object(type(self.app), "_now", lambda self: start):
            self.app.post_message(repair_id=self.repair.id, body="Rotors are <thin>")
            self.app.add_note(repair_id=self.repair.id, note="Paused: waiting")
        notes = str(self.repair.internal_notes)
        self.assertTrue(notes.startswith("<p>Customer waiting</p>"))
        self.assertIn(
            f"<strong>[{self.technician.display_name}]</strong> 2026-12-11 2:05 PM",
            notes,
        )
        self.assertIn("Rotors are &lt;thin&gt;", notes, "the text is escaped")
        self.assertLess(notes.index("Rotors"), notes.index("Paused: waiting"))

    def test_photos_are_counted_in_the_repair_notes(self):
        image = f"data:image/png;base64,{pixel()}"
        self.app.post_message(repair_id=self.repair.id, photos=[image, image])
        self.assertIn("(2 photos, in the conversation)", self.repair.internal_notes)

    def test_a_new_part_goes_in_the_repair_notes(self):
        self.app.new_part(repair_id=self.repair.id, name="Caliper Bracket")
        self.assertIn("Caliper Bracket", self.repair.internal_notes)

    def test_an_office_note_stays_out_of_the_repair_notes(self):
        self.office_note("Customer approved the pads")
        self.assertFalse(self.repair.internal_notes)

    def test_photos(self):
        image = pixel()
        thread = self.app.post_message(
            repair_id=self.repair.id, photos=[f"data:image/png;base64,{image}"]
        )
        (photo,) = thread["messages"][-1]["photos"]
        attachment = self.env["ir.attachment"].browse(photo["id"])
        self.assertEqual(attachment.raw, base64.b64decode(image))
        self.assertEqual(
            (attachment.res_model, attachment.res_id), ("repair.order", self.repair.id)
        )

    def test_a_broken_photo(self):
        with self.assertRaisesRegex(UserError, "didn't arrive whole"):
            self.app.post_message(repair_id=self.repair.id, photos=["not base64!"])

    def test_empty(self):
        with self.assertRaisesRegex(UserError, "empty"):
            self.app.post_message(repair_id=self.repair.id, body="   ")

    def test_markup_is_escaped(self):
        thread = self.app.post_message(
            repair_id=self.repair.id, body="<script>x</script>"
        )
        self.assertNotIn("<script>", str(self.repair.message_ids[:1].body))
        self.assertEqual(thread["messages"][-1]["body"], "<script>x</script>")

    def test_by_a_technician_without_an_email(self):
        """Nor a company email: the message still goes."""
        self.technician.email = False
        self.company.email = False
        self.app.post_message(repair_id=self.repair.id, body="Still fine")
        self.assertIn("Still fine", self.repair.message_ids[:1].body)

    # -- the office to the shop ----------------------------------------------

    def test_an_office_note_reaches_the_technician(self):
        message = self.office_note("Pads arrive Thursday")
        self.assertIn(self.technician.partner_id, self.notified(message))
        self.assertEqual(self.app.job(repair_id=self.repair.id)["unread_messages"], 1)
        inbox = self.app.inbox()
        self.assertEqual(inbox["unread"], 1)
        (conversation,) = inbox["conversations"]
        self.assertEqual(conversation["job_id"], self.repair.id)
        self.assertEqual(conversation["last"]["body"], "Pads arrive Thursday")
        self.assertTrue(conversation["last"]["from_office"])
        self.assertTrue(conversation["last"]["unread"])

        thread = self.app.mark_read(repair_id=self.repair.id)
        self.assertFalse(thread["messages"][-1]["unread"])
        self.assertEqual(self.app.inbox()["unread"], 0)

    def test_and_every_technician_who_wrote(self):
        helper = self._make_technician("Helper Tech", "helper.tech")
        self.env["repair.tech.app"].with_user(helper).post_message(
            repair_id=self.repair.id, body="I pulled the wheels"
        )
        message = self.office_note("Thanks both")
        self.assertIn(helper.partner_id, self.notified(message))
        self.assertIn(self.technician.partner_id, self.notified(message))

    def test_send_message_is_left_alone(self):
        """ "Send message" may email the customer: that is the office's own
        choice, and it doesn't become a shop message."""
        message = self.repair.with_user(self.office).message_post(
            body="Your car is ready",
            message_type="comment",
            subtype_xmlid="mail.mt_comment",
        )
        self.assertNotIn(self.technician.partner_id, self.notified(message))
        self.assertFalse(self.app.messages(repair_id=self.repair.id)["messages"])

    def test_no_one_hears_their_own_note(self):
        self.repair.technician_id = self.office
        message = self.office_note("Note to self")
        self.assertNotIn(self.office.partner_id, self.notified(message))

    # -- push --------------------------------------------------------------

    def test_register_a_device(self):
        key = self.app.push_key()
        self.assertTrue(key)
        self.app.register_push(
            endpoint="https://push.example.com/abc",
            keys={"p256dh": "p", "auth": "a"},
            vapid_public_key=key,
        )
        device = self.env["mail.push.device"].search(
            [("endpoint", "=", "https://push.example.com/abc")]
        )
        self.assertEqual(device.partner_id, self.technician.partner_id)
        self.app.unregister_push(endpoint="https://push.example.com/abc")
        self.assertFalse(device.exists())
