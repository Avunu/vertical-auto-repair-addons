# Copyright 2026 Avunu LLC (avu.nu)
# License AGPL-3.0 or later (https://www.gnu.org/licenses/agpl.html).

from odoo.tests import tagged

from odoo.addons.payroll_hours.tests.common import of_type
from odoo.addons.repair_tech_app.tests.common import TechCase, at


@tagged("post_install", "-at_install")
class TestPayrollRepair(TechCase):
    def _labels(self):
        tree = self.env["hr.attendance"].get_payroll_hours(
            [["employee_id", "=", self.employee.id]]
        )
        return [row["label"] for row in of_type(tree, "entry")]

    def test_job_reads_as_in_the_technician_app(self):
        self.attendance(at(8), at(12))
        self.line(self.repair, at(8), at(9), service=self.brakes)
        self.line(self.repair, at(9), at(10))
        with_service, without = self._labels()
        self.assertIn("SHOP-001", without)
        self.assertTrue(without.endswith(f" · {self.repair.name}"))
        self.assertEqual(with_service, f"{without} · Brake Job")

    def test_other_time_keeps_its_project(self):
        self.attendance(at(8), at(12))
        self.line(self.env["repair.order"], at(8), at(9))
        self.assertEqual(self._labels(), ["Shop Labor · Work"])
