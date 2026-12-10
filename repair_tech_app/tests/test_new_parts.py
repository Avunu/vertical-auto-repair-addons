# Copyright 2026 Avunu LLC (avu.nu)
# License AGPL-3.0 or later (https://www.gnu.org/licenses/agpl.html).

from odoo.exceptions import UserError
from odoo.tests import tagged

from .common import PNG_1PX, TechCase


@tagged("post_install", "-at_install")
class TestNewParts(TechCase):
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

    def new_part(self, **kwargs):
        kwargs.setdefault("name", "Caliper Bracket")
        return self.app.new_part(repair_id=self.repair.id, **kwargs)

    def added(self, result, product):
        return next(p for p in result["parts"] if p["product"]["id"] == product.id)

    def test_creates_the_part_for_review(self):
        result = self.new_part(part_number="CB-771", quantity=2, used=True)
        product = self.env["product.product"].search([("default_code", "=", "CB-771")])
        self.assertEqual(product.name, "Caliper Bracket")
        self.assertTrue(product.tech_to_review)
        self.assertEqual(product.tech_created_uid, self.technician)
        self.assertEqual(product.list_price, 0.0)
        self.assertEqual(
            product.categ_id,
            self.env.ref("repair_tech_app.product_category_shop_added"),
        )
        part = self.added(result, product)
        self.assertEqual((part["quantity_demand"], part["quantity_done"]), (2.0, 2.0))
        self.assertTrue(part["added_by_technician"])
        # In the catalog at once, so nobody creates it twice.
        self.assertIn(
            product.id, self.ids(self.app.catalog(search="CB-771")["records"])
        )

    def test_tells_the_office(self):
        self.new_part(part_number="CB-771", photos=[PNG_1PX])
        message = self.repair.message_ids[:1]
        self.assertIn("wasn't in the catalog", message.body)
        self.assertIn("[CB-771] Caliper Bracket", message.body)
        self.assertEqual(message.subtype_id, self.env.ref("mail.mt_note"))
        self.assertIn(
            self.office.partner_id, message.sudo().notification_ids.res_partner_id
        )
        self.assertEqual(len(message.attachment_ids), 1)

    def test_without_a_part_number(self):
        result = self.new_part(name="Heater hose, 5/8 in")
        product = self.env["product.product"].search(
            [("name", "=", "Heater hose, 5/8 in")]
        )
        self.assertFalse(product.default_code)
        self.added(result, product)

    def test_a_known_part_number_adds_that_part(self):
        """BP-100 is in the catalog: "bp 100" names it."""
        before = self.env["product.product"].search_count([])
        result = self.new_part(part_number="bp 100", quantity=3)
        self.assertEqual(self.env["product.product"].search_count([]), before)
        parts = [p for p in result["parts"] if p["product"]["id"] == self.part.id]
        self.assertIn(3.0, [p["quantity_demand"] for p in parts])

    def test_a_vendor_part_number_adds_that_part(self):
        self.env["product.supplierinfo"].create(
            {
                "partner_id": self.customer.id,
                "product_tmpl_id": self.other_part.product_tmpl_id.id,
                "product_code": "NAPA-9911",
            }
        )
        result = self.new_part(part_number="napa9911")
        self.added(result, self.other_part)

    def test_needs_a_description(self):
        with self.assertRaises(UserError):
            self.new_part(name="   ")

    def test_closed_job(self):
        self.repair.state = "done"
        with self.assertRaises(UserError):
            self.new_part()

    def test_mark_reviewed_prices_the_quote(self):
        order = self.env["sale.order"].create({"partner_id": self.customer.id})
        self.repair.sale_order_id = order
        self.new_part(part_number="CB-771")
        product = self.env["product.product"].search([("default_code", "=", "CB-771")])
        line = order.order_line.filtered(lambda line: line.product_id == product)
        self.assertEqual(line.price_unit, 0.0)
        product.list_price = 42.0
        product.product_tmpl_id.action_tech_mark_reviewed()
        self.assertFalse(product.tech_to_review)
        self.assertEqual(line.price_unit, 42.0)

    def test_taken_off_its_only_job_it_is_archived(self):
        self.new_part(part_number="CB-771")
        product = self.env["product.product"].search([("default_code", "=", "CB-771")])
        self.repair.move_ids.filtered(lambda m: m.product_id == product).unlink()
        self.assertFalse(product.active)
        self.assertFalse(product.tech_to_review)

    def test_a_reviewed_part_is_kept(self):
        self.new_part(part_number="CB-771")
        product = self.env["product.product"].search([("default_code", "=", "CB-771")])
        product.product_tmpl_id.action_tech_mark_reviewed()
        self.repair.move_ids.filtered(lambda m: m.product_id == product).unlink()
        self.assertTrue(product.active)

    def test_keeps_the_scanned_barcode(self):
        """Added from a scan, the part has the barcode: the next scan finds it."""
        self.new_part(barcode="0012345678905")
        product = self.env["product.product"].search(
            [("barcode", "=", "0012345678905")]
        )
        self.assertTrue(product.tech_to_review)
        scan = self.app.scan_part(repair_id=self.repair.id, code="0012345678905")
        self.assertTrue(scan["move_id"])

    def test_a_known_barcode_adds_that_part(self):
        self.other_part.barcode = "0099887766554"
        before = self.env["product.product"].search_count([])
        result = self.new_part(barcode="0099887766554")
        self.assertEqual(self.env["product.product"].search_count([]), before)
        self.added(result, self.other_part)

    def test_an_archived_new_part_comes_back_for_review(self):
        self.new_part(barcode="0012345678905")
        product = self.env["product.product"].search(
            [("barcode", "=", "0012345678905")]
        )
        self.repair.move_ids.filtered(lambda m: m.product_id == product).unlink()
        self.assertFalse(product.active)
        result = self.new_part(barcode="0012345678905")
        self.added(result, product)
        self.assertTrue(product.active)
        self.assertTrue(product.tech_to_review)

    def test_a_part_the_office_archived_stays_archived(self):
        self.other_part.write({"barcode": "0099887766554", "active": False})
        with self.assertRaisesRegex(UserError, "archived"):
            self.new_part(barcode="0099887766554")
        self.assertFalse(self.other_part.active)
