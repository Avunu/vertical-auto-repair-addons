# Copyright 2026 Avunu LLC (avu.nu)
# License AGPL-3.0 or later (https://www.gnu.org/licenses/agpl.html).

from datetime import timedelta
from unittest.mock import patch

from odoo import fields
from odoo.exceptions import UserError
from odoo.tests import tagged

from .common import TechCase


@tagged("post_install", "-at_install")
class TestTimers(TechCase):
    def running(self):
        return self.env["account.analytic.line"].search(
            [("employee_id", "=", self.employee.id), ("unit_amount", "=", 0)]
        )

    def timers(self, job):
        return {service["id"]: service["timer"] for service in job["services"]}

    def test_start_creates_a_running_entry(self):
        result = self.app.timer_start(
            repair_id=self.repair.id, service_id=self.brakes.id
        )
        timer = self.timers(result["job"])[self.brakes.id]
        self.assertTrue(timer["running"])
        self.assertTrue(timer["started_at"].endswith("Z"))
        self.assertTrue(result["job"]["timer_running"])
        line = self.running()
        self.assertEqual(line.repair_service_id, self.brakes)
        self.assertEqual(line.project_id, self.labor_project)
        # Named for the service alone: no job ID or vehicle in front of it.
        self.assertEqual(line.name, self.brakes.display_name)

    def test_stop_banks_the_time(self):
        start = fields.Datetime.now() - timedelta(minutes=90)
        with patch.object(type(self.app), "_now", lambda self: start):
            self.app.timer_start(repair_id=self.repair.id, service_id=self.brakes.id)
        job = self.app.timer_stop(repair_id=self.repair.id, service_id=self.brakes.id)
        self.assertFalse(self.timers(job)[self.brakes.id]["running"])
        brakes = next(s for s in job["services"] if s["id"] == self.brakes.id)
        self.assertAlmostEqual(brakes["my_hours"], 1.5, places=1)
        self.assertAlmostEqual(brakes["actual_hours"], 1.5, places=1)

    def test_stop_without_a_timer_does_nothing(self):
        job = self.app.timer_stop(repair_id=self.repair.id, service_id=self.brakes.id)
        self.assertFalse(job["timer_running"])

    def test_one_timer_per_person(self):
        """Starting a second timer stops the first at the very same instant:
        no overlap, no gap."""
        self.app.timer_start(repair_id=self.repair.id, service_id=self.brakes.id)
        first = self.running()
        other = self._make_repair()
        result = self.app.timer_start(
            repair_id=other.id, service_id=other.repair_service_ids[:1].id
        )
        self.assertEqual(result["stopped"]["repair_id"], self.repair.id)
        self.assertEqual(result["stopped"]["service_id"], self.brakes.id)
        second = self.running()
        self.assertEqual(len(second), 1)
        self.assertEqual(second.repair_order_id, other)
        self.assertTrue(first.unit_amount > 0, "stopped with a duration above zero")
        self.assertEqual(first.date_time_end.replace(microsecond=0), second.date_time)

    def test_starting_with_nothing_else_running_stops_nothing(self):
        result = self.app.timer_start(
            repair_id=self.repair.id, service_id=self.brakes.id
        )
        self.assertIsNone(result["stopped"])

    def test_starting_the_same_service_twice(self):
        self.app.timer_start(repair_id=self.repair.id, service_id=self.brakes.id)
        result = self.app.timer_start(
            repair_id=self.repair.id, service_id=self.brakes.id
        )
        self.assertIsNone(result["stopped"])
        self.assertEqual(len(self.running()), 1)

    def test_switching_right_after_starting(self):
        self.app.timer_start(repair_id=self.repair.id, service_id=self.brakes.id)
        self.app.timer_start(repair_id=self.repair.id, service_id=self.diagnostics.id)
        self.assertEqual(self.running().repair_service_id, self.diagnostics)

    def test_first_timer_of_the_day_clocks_in(self):
        result = self.app.timer_start(
            repair_id=self.repair.id, service_id=self.brakes.id
        )
        self.assertTrue(result["clocked_in"])
        self.assertEqual(self.employee.attendance_state, "checked_in")
        result = self.app.timer_start(
            repair_id=self.repair.id, service_id=self.diagnostics.id
        )
        self.assertFalse(result["clocked_in"], "not twice")

    def test_stop_running_from_anywhere(self):
        self.assertIsNone(self.app.stop_running())
        self.app.timer_start(repair_id=self.repair.id, service_id=self.brakes.id)
        job = self.app.stop_running()
        self.assertEqual(job["id"], self.repair.id)
        self.assertFalse(self.running())

    def test_only_accepted_services(self):
        self.brakes.accepted = False
        with self.assertRaisesRegex(UserError, "accepted service"):
            self.app.timer_start(repair_id=self.repair.id, service_id=self.brakes.id)

    def test_service_of_another_job(self):
        other = self._make_repair()
        with self.assertRaisesRegex(UserError, "accepted service"):
            self.app.timer_start(
                repair_id=self.repair.id, service_id=other.repair_service_ids[:1].id
            )

    def test_needs_an_employee(self):
        self.employee.user_id = False
        with self.assertRaisesRegex(UserError, "no employee"):
            self.app.timer_start(repair_id=self.repair.id, service_id=self.brakes.id)

    def test_needs_a_project(self):
        self.company.repair_timesheet_project_id = False
        with self.assertRaisesRegex(UserError, "timesheet project"):
            self.app.timer_start(repair_id=self.repair.id, service_id=self.brakes.id)

    def test_mine_is_only_my_time(self):
        """Everyone's time is everyone's, whoever's request recomputes it: a
        technician's record rules hide the others' entries."""
        other = self._make_technician("Other Tech", "other.tech")
        start = fields.Datetime.now() - timedelta(hours=5)
        self.line(self.repair, start, start + timedelta(hours=2), self.brakes)
        self.line(
            self.repair,
            start,
            start + timedelta(hours=1),
            self.brakes,
            employee=other.employee_id,
        )
        brakes = next(
            s
            for s in self.app.job(repair_id=self.repair.id)["services"]
            if s["id"] == self.brakes.id
        )
        self.assertAlmostEqual(brakes["my_hours"], 2.0)
        self.assertAlmostEqual(brakes["actual_hours"], 3.0)


@tagged("post_install", "-at_install")
class TestTimerTray(TechCase):
    def tray(self):
        return self.app.shift()["timers"]

    def running(self):
        return self.env["account.analytic.line"].search(
            [("employee_id", "=", self.employee.id), ("unit_amount", "=", 0)]
        )

    def test_a_started_timer_is_in_the_tray(self):
        self.app.timer_start(repair_id=self.repair.id, service_id=self.brakes.id)
        (timer,) = self.tray()
        self.assertEqual(timer["service_id"], self.brakes.id)
        self.assertEqual(timer["job_name"], self.repair.name)
        self.assertTrue(timer["running"])
        self.assertTrue(timer["started_at"])

    def test_pause_logs_the_time_and_keeps_it(self):
        start = fields.Datetime.now() - timedelta(minutes=30)
        with patch.object(type(self.app), "_now", lambda self: start):
            self.app.timer_start(repair_id=self.repair.id, service_id=self.brakes.id)
        job = self.app.timer_pause(repair_id=self.repair.id, service_id=self.brakes.id)
        self.assertFalse(self.running())
        brakes = next(s for s in job["services"] if s["id"] == self.brakes.id)
        self.assertFalse(brakes["timer"]["running"])
        self.assertTrue(brakes["timer"]["paused"])
        (timer,) = self.tray()
        self.assertFalse(timer["running"])
        self.assertIsNone(timer["started_at"])
        self.assertAlmostEqual(timer["logged_hours"], 0.5, places=1)

    def test_switching_keeps_the_first_paused(self):
        """Resuming one timer pauses the other: both stay in the tray, the
        running one first."""
        self.app.timer_start(repair_id=self.repair.id, service_id=self.brakes.id)
        self.app.timer_start(repair_id=self.repair.id, service_id=self.diagnostics.id)
        tray = self.tray()
        self.assertEqual(
            [(t["service_id"], t["running"]) for t in tray],
            [(self.diagnostics.id, True), (self.brakes.id, False)],
        )
        self.app.timer_start(repair_id=self.repair.id, service_id=self.brakes.id)
        self.assertEqual(
            [(t["service_id"], t["running"]) for t in self.tray()],
            [(self.brakes.id, True), (self.diagnostics.id, False)],
        )

    def test_pause_and_resume_at_once(self):
        """A pause and a resume in the same second don't overlap."""
        self.app.timer_start(repair_id=self.repair.id, service_id=self.brakes.id)
        self.app.timer_pause(repair_id=self.repair.id, service_id=self.brakes.id)
        self.app.timer_start(repair_id=self.repair.id, service_id=self.brakes.id)
        self.app.timer_pause(repair_id=self.repair.id, service_id=self.brakes.id)
        self.app.timer_start(repair_id=self.repair.id, service_id=self.brakes.id)
        lines = self.env["account.analytic.line"].search(
            [("repair_service_id", "=", self.brakes.id)], order="date_time"
        )
        self.assertEqual(len(lines), 3)
        for earlier, later in zip(lines, lines[1:], strict=False):
            self.assertLessEqual(earlier.date_time_end, later.date_time)

    def test_stop_takes_it_out_of_the_tray(self):
        self.app.timer_start(repair_id=self.repair.id, service_id=self.brakes.id)
        self.app.timer_pause(repair_id=self.repair.id, service_id=self.brakes.id)
        job = self.app.timer_stop(repair_id=self.repair.id, service_id=self.brakes.id)
        self.assertEqual(self.tray(), [])
        brakes = next(s for s in job["services"] if s["id"] == self.brakes.id)
        self.assertFalse(brakes["timer"]["paused"])

    def test_stop_running_takes_it_out_of_the_tray(self):
        self.app.timer_start(repair_id=self.repair.id, service_id=self.brakes.id)
        self.app.stop_running()
        self.assertEqual(self.tray(), [])

    def test_clocking_out_pauses(self):
        self.app.timer_start(repair_id=self.repair.id, service_id=self.brakes.id)
        self.app.clock_toggle()
        (timer,) = self.tray()
        self.assertFalse(timer["running"])

    def test_finishing_the_job_clears_its_timers(self):
        self.repair.action_repair_start()
        self.app.timer_start(repair_id=self.repair.id, service_id=self.brakes.id)
        self.app.timer_pause(repair_id=self.repair.id, service_id=self.brakes.id)
        self.app.timer_start(repair_id=self.repair.id, service_id=self.diagnostics.id)
        self.app.finish(repair_id=self.repair.id)
        self.assertEqual(self.tray(), [])

    def test_a_closed_job_drops_out(self):
        self.app.timer_start(repair_id=self.repair.id, service_id=self.brakes.id)
        self.app.timer_pause(repair_id=self.repair.id, service_id=self.brakes.id)
        self.repair.action_repair_cancel()
        self.assertEqual(self.tray(), [])

    def test_the_tray_is_personal(self):
        other = self._make_technician("Other Tech", "other.tech")
        self.app.timer_start(repair_id=self.repair.id, service_id=self.brakes.id)
        self.app.timer_pause(repair_id=self.repair.id, service_id=self.brakes.id)
        theirs = self.env["repair.tech.app"].with_user(other)
        self.assertEqual(theirs.shift()["timers"], [])
        self.assertFalse(
            self.env["repair.tech.timer"].with_user(other).search([]),
            "another technician's tray is out of reach",
        )

    def test_open_to_any_internal_user(self):
        """Not only Technicians: an internal user trying the app (an admin,
        a timesheet user) reads their own tray rather than failing the
        screen."""
        user = (
            self.env["res.users"]
            .with_context(no_reset_password=True)
            .create(
                {
                    "name": "Plain User",
                    "login": "plain.user",
                    "groups_id": [(6, 0, [self.env.ref("base.group_user").id])],
                }
            )
        )
        Timer = self.env["repair.tech.timer"].with_user(user)
        self.assertFalse(Timer.search([]))
        Timer.create({"repair_service_id": self.brakes.sudo().id})
        self.assertEqual(len(Timer.search([])), 1)
