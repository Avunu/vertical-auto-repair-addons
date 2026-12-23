# Copyright 2026 Avunu LLC (avu.nu)
# License AGPL-3.0 or later (https://www.gnu.org/licenses/agpl.html).

from datetime import timedelta
from uuid import uuid4

from odoo import fields
from odoo.exceptions import UserError, ValidationError
from odoo.tests import tagged

from .common import PNG_1PX, TechCase


@tagged("post_install", "-at_install")
class TestSavedActions(TechCase):
    """What a device saved while the server was down, sent afterwards."""

    def setUp(self):
        super().setUp()
        self.now = fields.Datetime.now()

    def perform(self, method, minutes_ago=0, key=None, app=None, **params):
        return (self.app if app is None else app).perform(
            key=key or str(uuid4()),
            uid=self.technician.id,
            method=method,
            params=params,
            seconds_ago=int(minutes_ago * 60),
        )

    def timer(self, verb, service=None, minutes_ago=0, **kwargs):
        service = service or self.brakes
        return self.perform(
            f"timer_{verb}",
            minutes_ago,
            repair_id=service.repair_id.id,
            service_id=service.id,
            **kwargs,
        )

    def lines(self):
        return (
            self.env["account.analytic.line"]
            .search([("employee_id", "=", self.employee.id)])
            .sorted("date_time")
        )

    def attendances(self):
        return self.env["hr.attendance"].search(
            [("employee_id", "=", self.employee.id)], order="check_in"
        )

    def assertAgo(self, value, minutes, message=None):
        self.assertAlmostEqual(
            value,
            self.now - timedelta(minutes=minutes),
            delta=timedelta(seconds=10),
            msg=message,
        )

    def test_now(self):
        """What isn't late is what the facade itself does."""
        answer = self.timer("start")
        self.assertEqual(answer["status"], "done")
        self.assertTrue(answer["result"]["job"]["timer_running"])
        self.assertAgo(self.lines().date_time, 0)

    def test_a_timer_keeps_its_times(self):
        self.timer("start", minutes_ago=120)
        self.timer("pause", minutes_ago=90)
        self.timer("start", minutes_ago=60)
        self.timer("stop", minutes_ago=45)
        first, second = self.lines()
        self.assertAgo(first.date_time, 120)
        self.assertAgo(second.date_time, 60)
        self.assertAlmostEqual(first.unit_amount, 0.5, places=2)
        self.assertAlmostEqual(second.unit_amount, 0.25, places=2)
        self.assertFalse(self.app.shift()["timers"], "stopped: out of the tray")

    def test_switching_leaves_no_gap(self):
        self.timer("start", minutes_ago=60)
        self.timer("start", self.diagnostics, minutes_ago=30)
        first, second = self.lines()
        self.assertAlmostEqual(first.unit_amount, 0.5, places=2)
        self.assertAgo(second.date_time, 30)
        self.assertFalse(second.unit_amount, "still running")

    def test_start_and_pause_in_the_same_second(self):
        self.timer("start", minutes_ago=60)
        self.timer("pause", minutes_ago=60)
        self.timer("start", self.diagnostics, minutes_ago=60)
        first, second = self.lines()
        self.assertGreater(first.unit_amount, 0)
        self.assertAgo(second.date_time, 60)

    def test_the_first_timer_clocked_in_then(self):
        self.timer("start", minutes_ago=60)
        self.assertAgo(self.attendances().check_in, 60)

    def test_the_time_clock(self):
        self.perform("clock_toggle", 240, clock_in=True)
        self.timer("start", minutes_ago=200)
        self.perform("clock_toggle", 60, clock_in=False)
        attendance = self.attendances()
        self.assertAgo(attendance.check_in, 240)
        self.assertAgo(attendance.check_out, 60)
        self.assertAlmostEqual(
            self.lines().unit_amount, 140 / 60, places=2, msg="stopped with the shift"
        )

    def test_clocking_in_twice(self):
        self.perform("clock_toggle", 60, clock_in=True)
        answer = self.perform("clock_toggle", clock_in=True)
        self.assertTrue(answer["result"]["clocked_in"])
        self.assertEqual(len(self.attendances()), 1)

    def test_clocking_in_again_after_the_last_clock_out(self):
        """A quick out and in: never before the clock-out it follows."""
        self.perform("clock_toggle", 60, clock_in=True)
        self.perform("clock_toggle", 30, clock_in=False)
        self.perform("clock_toggle", 30.5, clock_in=True)
        first, second = self.attendances()
        self.assertGreaterEqual(second.check_in, first.check_out)

    def test_once(self):
        key = str(uuid4())
        params = {"repair_id": self.repair.id, "body": "Rotors are scored"}
        before = len(self.repair.message_ids)
        self.assertEqual(
            self.perform("post_message", key=key, **params)["status"], "done"
        )
        again = self.perform("post_message", key=key, **params)
        self.assertEqual(again, {"status": "repeated", "result": None})
        self.assertEqual(len(self.repair.message_ids), before + 1)

    def test_a_refused_one_may_be_tried_again(self):
        """The key goes with what it did: call_kw rolls both back."""
        key = str(uuid4())
        with self.assertRaises(UserError), self.env.cr.savepoint():
            self.perform("post_message", key=key, repair_id=self.repair.id, body=" ")
        answer = self.perform(
            "post_message", key=key, repair_id=self.repair.id, body="Now with words"
        )
        self.assertEqual(answer["status"], "done")

    def test_a_message_keeps_its_time(self):
        answer = self.perform(
            "post_message",
            45,
            repair_id=self.repair.id,
            body="Rotors are scored",
            photos=[PNG_1PX],
        )
        message = self.repair.message_ids[:1]
        self.assertAgo(message.date, 45)
        self.assertEqual(len(message.attachment_ids), 1)
        self.assertEqual(answer["result"]["messages"][-1]["body"], "Rotors are scored")

    def test_somebody_elses(self):
        other = self._make_technician("Other Technician", "other.tech")
        answer = self.perform(
            "add_note",
            app=self.app.with_user(other),
            repair_id=self.repair.id,
            note="Not mine",
        )
        self.assertEqual(answer, {"status": "other_user", "result": None})
        self.assertNotIn("Not mine", self.repair.message_ids[:1].body or "")

    def test_too_late(self):
        with self.assertRaisesRegex(UserError, "7 days"):
            self.timer("start", minutes_ago=8 * 24 * 60)

    def test_only_what_a_device_may_save(self):
        for method in ("finish", "delete_timesheet", "unlink", "_stop_lines"):
            with self.subTest(method), self.assertRaises(ValidationError):
                self.perform(method, repair_id=self.repair.id)

    def test_an_actions_own_arguments_are_checked(self):
        with self.assertRaises(ValidationError):
            self.perform("timer_start", repair_id=self.repair.id)

    def test_a_newer_timer_isnt_stopped(self):
        """Started since on another device: an older tap doesn't touch it."""
        self.timer("start", self.diagnostics, minutes_ago=10)
        with self.assertRaisesRegex(UserError, "Timesheets"), self.env.cr.savepoint():
            self.timer("start", minutes_ago=60)
        self.timer("stop", self.diagnostics, minutes_ago=30)
        self.assertFalse(self.lines().unit_amount, "still running")

    def test_not_over_time_already_logged(self):
        """Work logged since stays as it is; the overlap is refused, not
        moved to another hour."""
        self.timer("start", self.diagnostics, minutes_ago=30)
        self.timer("stop", self.diagnostics, minutes_ago=20)
        with self.assertRaises(ValidationError), self.env.cr.savepoint():
            self.timer("start", minutes_ago=60)
        self.assertEqual(len(self.lines()), 1)

    def test_old_keys_are_forgotten(self):
        self.timer("start")
        Saved = self.env["repair.tech.saved.action"]
        kept = Saved.search([])
        self.assertEqual(kept.user_id, self.technician)
        Saved._gc_saved_actions()
        self.assertTrue(kept.exists())
        kept.received = self.now - timedelta(days=61)
        Saved._gc_saved_actions()
        self.assertFalse(kept.exists())
