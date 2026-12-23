# Copyright 2026 Avunu LLC (avu.nu)
# License AGPL-3.0 or later (https://www.gnu.org/licenses/agpl.html).
from odoo.tests import HttpCase, tagged


@tagged("post_install", "-at_install")
class TestServiceDescriptionTour(HttpCase):
    @classmethod
    def setUpClass(cls):
        super().setUpClass()
        labor = cls.env["product.product"].create(
            {"name": "Tour Labor", "type": "service"}
        )
        cls.repair = cls.env["repair.order"].create(
            {
                "partner_id": cls.env["res.partner"]
                .create({"name": "Tour Customer"})
                .id,
                "repair_service_ids": [(0, 0, {"product_id": labor.id})],
            }
        )

    def open_repair(self, tour):
        self.start_tour(
            f"/odoo/action-repair.action_repair_order_tree/{self.repair.id}",
            tour,
            login="admin",
        )

    def test_write_in_the_dialog(self):
        self.open_repair("repair_service_description_tour")
        self.assertEqual(
            self.repair.repair_service_ids.display_name,
            "Tour Labor\nReplaced both front rotors\nRoad tested",
        )

    def test_read_only_once_done(self):
        self.repair.state = "done"
        self.open_repair("repair_service_description_locked_tour")
        self.assertEqual(self.repair.repair_service_ids.display_name, "Tour Labor")
