# Copyright 2026 Avunu LLC (avu.nu)
# License AGPL-3.0 or later (https://www.gnu.org/licenses/agpl.html).

import logging
from datetime import datetime, time, timedelta
from zoneinfo import ZoneInfo, ZoneInfoNotFoundError

from odoo import _, models
from odoo.exceptions import UserError

from odoo.addons.repair_tech_api.facade import aware, facade, naive_utc
from odoo.addons.repair_tech_api.schemas import Ref

from ..schemas import (
    AppOptions,
    Code,
    JobDetail,
    JobSummary,
    Service,
    Shift,
    TechSession,
    Timer,
    TimerStarted,
    TrayTimer,
)
from .repair_tech_app import (
    SAVED_AT,
    SAVED_SLACK,
    _job_label,
    _ref,
    _service_name,
    plaintext,
)

_logger = logging.getLogger(__name__)


# One facade model, split by screen across files on purpose.
class RepairTechApp(models.AbstractModel):
    _inherit = "repair.tech.app"  # pylint: disable=consider-merging-classes-inherited

    # ------------------------------------------------------------------
    # Who, and their day
    # ------------------------------------------------------------------

    @facade
    def session(self) -> TechSession:
        """The signed-in technician, their company and employee, and the
        shop's settings for the app."""
        user = self.env.user
        employee = user.employee_id
        return TechSession(
            uid=user.id,
            name=user.name,
            lang=user.lang or "en_US",
            tz=user.tz or None,
            company=Ref(id=self.env.company.id, name=self.env.company.name),
            employee=Ref(id=employee.id, name=employee.name) if employee else None,
            options=AppOptions(
                allow_finish=self._option("allow_finish", True),
                require_photo_on_fail=self._option("require_photo_on_fail"),
            ),
        )

    @facade
    def shift(self) -> Shift:
        """Clocked in or not, today's clocked hours, and the job timer running
        anywhere. Polled by the app's header."""
        return self._shift()

    @facade
    def clock_toggle(self, clock_in: bool | None = None) -> Shift:
        """Clock in, or out. Clocking out stops a running job timer
        (models/hr_employee.py). ``clock_in`` says which one is meant: if the
        technician already is, nothing changes."""
        employee = self._employee()
        clocked_in = employee.sudo().attendance_state == "checked_in"
        if clock_in is not None and clock_in == clocked_in:
            return self._shift()
        employee._attendance_action_change()
        return self._shift()

    def _employee(self):
        employee = self.env.user.employee_id
        if not employee:
            raise UserError(
                _("Your user has no employee, so it can't clock in or log time.")
            )
        return employee

    def _shift(self):
        employee = self.env.user.employee_id
        running = self._running_timer(self._running_lines())
        if not employee:
            return Shift(
                clocked_in=False,
                since=None,
                hours_today=0.0,
                running=running,
                timers=self._tray(),
            )
        # attendance_state and hr.attendance are HR-officer fields; a
        # technician reads only their own employee's, here.
        employee = employee.sudo()
        clocked_in = employee.attendance_state == "checked_in"
        start, end = self._today_bounds()
        now = self._now()
        attendances = (
            self.env["hr.attendance"]
            .sudo()
            .search(
                [
                    ("employee_id", "=", employee.id),
                    ("check_in", "<", end),
                    "|",
                    ("check_out", "=", False),
                    ("check_out", ">", start),
                ]
            )
        )
        seconds = sum(
            (min(a.check_out or now, end) - max(a.check_in, start)).total_seconds()
            for a in attendances
        )
        return Shift(
            clocked_in=clocked_in,
            since=aware(employee.last_check_in) if clocked_in else None,
            hours_today=max(seconds, 0) / 3600,
            running=running,
            timers=self._tray(),
        )

    def _today_bounds(self):
        """Today in the user's time zone, as the naive UTC Odoo stores."""
        try:
            zone = ZoneInfo(self.env.context.get("tz") or self.env.user.tz or "UTC")
        except ZoneInfoNotFoundError:
            zone = ZoneInfo("UTC")
        today = aware(self._now()).astimezone(zone).date()
        start = datetime.combine(today, time.min, tzinfo=zone)
        end = datetime.combine(today + timedelta(days=1), time.min, tzinfo=zone)
        return naive_utc(start), naive_utc(end)

    # ------------------------------------------------------------------
    # Jobs
    # ------------------------------------------------------------------

    @facade
    def jobs(self) -> list[JobSummary]:
        """The technician's jobs: assigned, shared through the appointment
        type, or unassigned. Priority first, then by schedule."""
        running = self._running_lines()
        return [self._job_summary(job, running) for job in self._job_search()]

    @facade
    def finished_jobs(self) -> list[JobSummary]:
        """The technician's jobs finished in the last two weeks, the last one
        first: there is often something to add once the work is done."""
        running = self._running_lines()
        return [self._job_summary(job, running) for job in self._finished_job_search()]

    @facade
    def find_job(self, code: Code) -> JobSummary | None:
        """A job from a scanned or typed code: its reference, its quote's
        number, the VIN, the plate or the unit number. ``None`` if nothing
        matches."""
        repair = self._job_from_code(code.strip())
        return self._job_summary(repair) if repair else None

    def _job_from_code(self, code):
        """Cheapest and most specific first: the order's own reference is what
        the shop prints, so it wins over a plate a customer might bring twice.
        Newest first within each: a plate or VIN matches every past visit, and
        the technician means the current one."""
        Repair = self.env["repair.order"]
        for domain in (
            [("name", "=ilike", code)],
            [("sale_order_id.name", "=ilike", code)],
            [("vehicle_id.vin_sn", "=ilike", code)],
            [("vehicle_id.license_plate", "=ilike", code)],
            # Last: a unit number is only unique within one customer's fleet.
            [("vehicle_id.unit_number", "=ilike", code)],
        ):
            repair = Repair.search(
                domain + [("company_id", "in", self.env.companies.ids)],
                order="id desc",
                limit=1,
            )
            if repair:
                return repair
        return Repair

    @facade
    def job(self, repair_id: int) -> JobDetail:
        """The job hub: the vehicle, the concern, the services with their
        timers, and what the technician may do next."""
        return self._job_detail(self._get_job(repair_id))

    @facade
    def start_repair(self, repair_id: int) -> JobDetail:
        """Move a confirmed job to Under Repair."""
        repair = self._get_job(repair_id)
        if repair.state == "draft":
            # Core action_repair_start would confirm a draft order on its own,
            # skipping the office's review of what the customer approved. A
            # draft job can be open for diagnosis, but repair work waits for
            # the office to confirm it.
            raise UserError(
                _("%s isn't confirmed yet. Ask the office to confirm it.", repair.name)
            )
        if repair.state == "confirmed":
            repair.action_repair_start()
        return self._job_detail(repair)

    @facade
    def finish(self, repair_id: int) -> JobDetail:
        """Complete the repair (core ``action_repair_end``). The technician's
        timer on the job stops: the work is done."""
        repair = self._get_job(repair_id)
        if not self._option("allow_finish", True):
            raise UserError(_("The office closes jobs in this shop."))
        if repair.state != "under_repair":
            raise UserError(_("Only a job under repair can be finished."))
        self._stop_lines(self._running_lines(repair))
        # The work is done: nothing on it is left to resume.
        self._close_timers(repair.repair_service_ids)
        # repair_service_workflow turns action_repair_end into a "Finalize
        # Repair" wizard for the office; the app can't show it, so skip it.
        repair.with_context(skip_service_finalize_wizard=True).action_repair_end()
        return self._job_detail(repair)

    # ------------------------------------------------------------------
    # Timers
    # ------------------------------------------------------------------

    @facade
    def timer_start(self, repair_id: int, service_id: int) -> TimerStarted:
        """Start timing a service, or resume it from the tray. A timer running
        anywhere else stops at the same instant and stays in the tray, paused;
        the first timer of the day clocks the technician in."""
        repair = self._get_job(repair_id)
        service = self._get_service(repair, service_id)
        employee = self._employee()
        if not repair._timesheet_default_project():
            raise UserError(_("No timesheet project is set for repairs (Settings)."))
        if self._running_lines(repair, service):
            self._open_timer(service)
            return TimerStarted(
                job=self._job_detail(repair), clocked_in=False, stopped=None
            )

        # One technician, one running timer. The old one stops at the very
        # moment the new one starts, so they can't overlap: the *next* whole
        # second. Whole, because Odoo stores no microseconds on the new line;
        # next, so a timer started a moment ago still stops with a duration
        # above zero (zero is what marks a timer as running).
        start = self._next_start(employee)
        running = self._running_lines()
        self._check_not_overtaken(running)
        stopped = self._running_timer(running)
        if running:
            start = max([start, *running.mapped("date_time")]) + timedelta(seconds=1)
            self._stop_lines(running, start)
            # Switched away from, not finished: it stays one tap away.
            self._open_timer(running.repair_service_id, touch=False)
        clocked_in = self._clock_in(employee)
        self.env["account.analytic.line"].create(
            {
                # The line is named for the service it is logged against. The
                # job is its repair order, and the office's Service column
                # shows it; a job ID or vehicle here only pushes the service
                # off the table cell.
                "name": service.display_name,
                "project_id": repair._timesheet_default_project().id,
                "employee_id": employee.id,
                "user_id": self.env.uid,
                "repair_order_id": repair.id,
                "repair_service_id": service.id,
                "date_time": start,
                # Zero marks the line as running; the time control fills it
                # in on stop.
                "unit_amount": 0.0,
            }
        )
        self._open_timer(service)
        return TimerStarted(
            job=self._job_detail(repair), clocked_in=clocked_in, stopped=stopped
        )

    @facade
    def timer_pause(self, repair_id: int, service_id: int) -> JobDetail:
        """Pause a service's timer: its time so far is logged, and it stays in
        the tray to resume. Pausing a paused timer does nothing."""
        repair = self._get_job(repair_id)
        service = self._get_service(repair, service_id)
        self._stop_lines(self._running_lines(repair, service))
        self._open_timer(service)
        return self._job_detail(repair)

    @facade
    def timer_stop(self, repair_id: int, service_id: int) -> JobDetail:
        """Stop timing a service: its time is logged and it leaves the tray.
        Stopping a paused timer only takes it out of the tray."""
        repair = self._get_job(repair_id)
        # Not _get_service: a service the office has since un-accepted can
        # still be taken out of the tray.
        service = repair.repair_service_ids.filtered(lambda s: s.id == service_id)
        if not service:
            raise UserError(_("That service isn't on this job."))
        self._stop_lines(self._running_lines(repair, service))
        self._close_timers(service)
        return self._job_detail(repair)

    @facade
    def stop_running(self) -> JobDetail | None:
        """Stop whatever timer the technician has running, from anywhere in
        the app; it leaves the tray. The job it ran on, or ``None`` if nothing
        was running."""
        running = self._running_lines()
        if not running:
            return None
        repair = running[:1].repair_order_id
        services = running.repair_service_id
        self._stop_lines(running)
        self._close_timers(services)
        return self._job_detail(repair) if repair else None

    # ------------------------------------------------------------------
    # The timer tray
    # ------------------------------------------------------------------

    def _tray_records(self, services=None):
        domain = [("user_id", "=", self.env.uid)]
        if services is not None:
            domain.append(("repair_service_id", "in", services.ids))
        return self.env["repair.tech.timer"].search(domain)

    def _open_timer(self, services, touch=True):
        """Put services in the tray; ``touch`` moves them to its top."""
        open_ = self._tray_records(services)
        if touch and open_:
            open_.last_active = self._now()
        missing = services - open_.repair_service_id
        if missing:
            self.env["repair.tech.timer"].create(
                [
                    {"repair_service_id": service.id, "last_active": self._now()}
                    for service in missing
                ]
            )

    def _close_timers(self, services):
        self._tray_records(services).unlink()

    def _tray(self):
        """The tray: the running timer first, then the paused ones.

        A running timer shows whether or not it was opened from the app (a
        line started in the back office runs all the same). A paused one
        drops out once its job is closed or its service no longer accepted:
        there is nothing left to resume.
        """
        running = self._running_lines()
        services = running.repair_service_id | self._tray_records().repair_service_id
        employee = self.env.user.employee_id
        timers = []
        for service in services:
            line = running.filtered(
                lambda line, s=service: line.repair_service_id == s
            )[:1]
            repair = service.repair_id
            if not line and (
                not service.accepted or repair.state in ("done", "cancel")
            ):
                continue
            timers.append(
                TrayTimer(
                    repair_id=repair.id,
                    service_id=service.id,
                    job_name=repair.name,
                    job_label=_job_label(repair),
                    service_name=_service_name(service),
                    running=bool(line),
                    started_at=aware(line.date_time) if line else None,
                    logged_hours=self._my_hours(service, employee),
                    estimated_hours=service.estimated_time,
                )
            )
        return timers

    def _my_hours(self, service, employee):
        """The employee's logged time on a service; a running line counts
        nothing until it stops."""
        if not employee:
            return 0.0
        return sum(
            service.analytic_line_ids.filtered(
                lambda line: line.employee_id == employee
            ).mapped("unit_amount")
        )

    def _check_not_overtaken(self, running):
        """A start saved on one device doesn't stop a timer the technician
        started since on another."""
        if not self.env.context.get(SAVED_AT):
            return
        if running.filtered(lambda line: line.date_time > self._now() + SAVED_SLACK):
            raise UserError(
                _(
                    "Another timer was started after this one was saved. Add "
                    "this time in Timesheets."
                )
            )

    def _next_start(self, employee):
        """When a new timer starts: now, on a whole second (Odoo stores no
        microseconds), but never before the technician's last stretch ended.

        Pausing one timer and resuming another in the same second, or
        switching twice in one, would otherwise start the new line inside the
        last one, which the no-overlap rule refuses. An end is rounded up: the
        time control stores a duration in hours, which need not land on a
        whole second, and a clock-out stops a timer with microseconds.
        """
        start = self._now()
        domain = [
            ("employee_id", "=", employee.id),
            ("repair_order_id", "!=", False),
            ("date_time", ">", start - timedelta(days=1)),
            ("unit_amount", ">", 0),
        ]
        if self.env.context.get(SAVED_AT):
            # Not behind work logged since: that would move a saved start by
            # hours. If the two overlap, the rule refuses it and says so.
            domain.append(("date_time", "<=", start + SAVED_SLACK))
        recent = self.env["account.analytic.line"].search(domain)
        for line in recent:
            end = line.date_time_end
            if not end:
                continue
            if end.microsecond:
                end = end.replace(microsecond=0) + timedelta(seconds=1)
            start = max(start, end)
        return start

    def _stop_lines(self, lines, at=None):
        """Stop running timer lines on a whole second, never at or before one
        started: a quick switch can start a line a second ahead of the clock,
        and a zero duration would read as still running."""
        at = at or self._now()
        if self.env.context.get(SAVED_AT):
            # A stop saved earlier isn't about a timer started since.
            lines = lines.filtered(lambda line: line.date_time <= at + SAVED_SLACK)
        for line in lines:
            line.with_context(
                stop_dt=max(at, line.date_time + timedelta(seconds=1))
            ).button_end_work()

    def _clock_in(self, employee):
        """Working on a job means being at work: clock in if not already.

        Never blocks the timer: a clock-in that fails is logged, not raised.
        The employee's own action, as the Clock In button is: no sudo, only the
        read of the HR-restricted state.
        """
        if employee.sudo().attendance_state == "checked_in":
            return False
        try:
            with self.env.cr.savepoint():
                employee._attendance_action_change()
        except UserError:
            _logger.warning("Could not clock %s in", employee.name, exc_info=True)
            return False
        return True

    # ------------------------------------------------------------------
    # Record -> schema
    # ------------------------------------------------------------------

    def _job_detail(self, repair):
        running = self._running_lines(repair)
        employee = self.env.user.employee_id
        paused = self._tray_records(repair.repair_service_ids).repair_service_id
        services = []
        for service in repair.repair_service_ids.filtered("accepted"):
            line = running.filtered(
                lambda line, s=service: line.repair_service_id == s
            )[:1]
            services.append(
                Service(
                    id=service.id,
                    name=_service_name(service),
                    estimated_hours=service.estimated_time,
                    actual_hours=service.actual_time,
                    my_hours=self._my_hours(service, employee),
                    timer=Timer(
                        running=bool(line),
                        started_at=aware(line.date_time) if line else None,
                        paused=not line and service in paused,
                    ),
                )
            )
        return JobDetail(
            **self._job_summary_values(repair, running),
            internal_notes=plaintext(repair.internal_notes),
            repair_request=repair.repair_request or "",
            odometer_in=repair.odometer_in or 0.0,
            odometer_unit=repair.vehicle_odometer_unit or "",
            under_warranty=repair.under_warranty,
            sale_order=_ref(repair.sale_order_id),
            services=services,
            inspection_count=len(
                repair.inspection_ids.filtered(lambda i: i.state != "cancel")
            ),
            can_start=repair.state == "confirmed",
            can_finish=repair.state == "under_repair"
            and self._option("allow_finish", True),
            can_edit_parts=repair.state in ("draft", "confirmed", "under_repair"),
        )
