# Copyright 2026 Avunu LLC (avu.nu)
# License AGPL-3.0 or later (https://www.gnu.org/licenses/agpl.html).

import re

from odoo import Command, _, models
from odoo.exceptions import UserError
from odoo.osv import expression

from odoo.addons.repair_tech_api.facade import facade
from odoo.addons.repair_tech_api.schemas import Ref

from ..schemas import (
    CatalogPage,
    CatalogProduct,
    Code,
    Page,
    Part,
    PartList,
    PartName,
    PartScan,
    PositiveQuantity,
    Product,
    Quantity,
)
from .repair_tech_app import EDITABLE_REPAIR_STATES, _selection_label
from .tech_inspections import ImageData


def _part_number_key(code):
    """A part number as it is compared: letters and digits only, upper
    case ("ab-123 4" names AB1234)."""
    return re.sub(r"[^0-9A-Z]", "", (code or "").upper())


# One facade model, split by screen across files on purpose.
class RepairTechApp(models.AbstractModel):
    _inherit = "repair.tech.app"  # pylint: disable=consider-merging-classes-inherited

    # ------------------------------------------------------------------
    # Parts on the job
    # ------------------------------------------------------------------

    @facade
    def parts(self, repair_id: int) -> PartList:
        """The parts the job expects, and what has been used so far."""
        return self._part_list(self._get_job(repair_id))

    @facade
    def scan_part(self, repair_id: int, code: Code) -> PartScan:
        """What a scanned barcode is: one of the job's parts, a product the
        job doesn't have yet (to offer adding it), or neither (to offer adding
        it as a new part). Matches the barcode, then the internal reference,
        then a lot or serial number."""
        repair = self._get_job(repair_id)
        code = code.strip()
        products = self._products_from_code(code)
        if not products:
            products = self._lots_from_code(code).product_id
        if not products:
            return PartScan(move_id=None, product=None)
        # An internal reference or a lot number needn't be unique: the job's
        # own part wins over a namesake from the catalogue.
        move = self._job_parts(repair).filtered(lambda m: m.product_id in products)[:1]
        if move:
            return PartScan(move_id=move.id, product=None)
        return PartScan(move_id=None, product=self._catalog_product(products[:1]))

    @facade
    def set_part_quantity(
        self,
        move_id: int,
        quantity: Quantity,
        lot_id: int | None = None,
        lot_name: str | None = None,
    ) -> PartList:
        """Record how much of a part was used, with its lot or serial when it
        is tracked: ``lot_id`` from a picker, ``lot_name`` from a scanner.

        Writes ``stock.move.quantity`` only: changing the demand
        (``product_uom_qty``) would make core rewrite the customer's approved
        quote line.
        """
        move = self._get_part(move_id)
        self._check_parts_editable(move.repair_id)
        lot = None
        if lot_id:
            lot = self.env["stock.lot"].browse(lot_id).exists()
            if not lot or lot.product_id != move.product_id:
                raise UserError(_("That lot isn't one of %s.", move.product_id.name))
        elif lot_name:
            lot = self._lot_from_code(lot_name.strip(), move.product_id)
            if not lot:
                raise UserError(
                    _("No lot or serial %(lot)s for %(product)s.")
                    % {"lot": lot_name, "product": move.product_id.name}
                )
        self._set_move_quantity(move, quantity, lot)
        return self._part_list(move.repair_id)

    @facade
    def use_all(self, move_id: int) -> PartList:
        """Mark the whole expected quantity as used. Not for tracked parts:
        their lots or serials have to be scanned."""
        move = self._get_part(move_id)
        self._check_parts_editable(move.repair_id)
        if move.product_id.tracking != "none":
            raise UserError(
                _("%s is tracked: scan its lot or serial.", move.product_id.name)
            )
        self._set_move_quantity(move, move.product_uom_qty)
        return self._part_list(move.repair_id)

    @facade
    def reset_part(self, move_id: int) -> PartList:
        """Undo the part's usage: back to nothing used."""
        move = self._get_part(move_id)
        self._check_parts_editable(move.repair_id)
        self._set_move_quantity(move, 0.0)
        return self._part_list(move.repair_id)

    def _get_part(self, move_id):
        move = self.env["stock.move"].browse(move_id).exists()
        if not move or not move.repair_id or move.repair_line_type != "add":
            raise UserError(_("That part is no longer on the job."))
        return move

    def _set_move_quantity(self, move, quantity, lot=None):
        tracking = move.product_id.tracking
        if (
            tracking != "none"
            and quantity
            and not lot
            and not move.move_line_ids.lot_id
        ):
            raise UserError(
                _("%s is tracked: scan its lot or serial.", move.product_id.name)
            )
        if tracking == "serial" and lot:
            # One unit per serial; core's inverse spreads them over move lines.
            move.lot_ids = [Command.link(lot.id)]
        else:
            move.quantity = quantity
            if lot:
                lines = move.move_line_ids.filtered(lambda line: not line.lot_id)
                (lines or move.move_line_ids).write({"lot_id": lot.id})
        move.picked = bool(move.quantity)

    def _products_from_code(self, code):
        """Products a code names: by barcode (unique), else by internal
        reference (not necessarily)."""
        Product = self.env["product.product"]
        for domain in ([("barcode", "=", code)], [("default_code", "=ilike", code)]):
            products = Product.search(domain, limit=50)
            if products:
                return products
        return Product

    def _lots_from_code(self, code):
        return self.env["stock.lot"].search([("name", "=", code)], limit=50)

    def _lot_from_code(self, code, product=None):
        domain = [("name", "=", code)]
        if product:
            domain.append(("product_id", "=", product.id))
        return self.env["stock.lot"].search(domain, limit=1)

    # ------------------------------------------------------------------
    # Catalog
    # ------------------------------------------------------------------

    @facade
    def catalog_categories(self) -> list[Ref]:
        """Product categories, for the catalog's filter."""
        return [
            Ref(id=categ.id, name=categ.display_name)
            for categ in self.env["product.category"].search([], limit=200)
        ]

    @facade
    def catalog(
        self,
        search: str | None = None,
        category_id: int | None = None,
        page: Page = 1,
    ) -> CatalogPage:
        """Browse the parts catalog: goods that can be purchased, by name,
        internal reference or barcode."""
        size = self._option_int("catalog_page_size", 30)
        domain = [
            # 18.0: goods are type 'consu'; is_storable only tells stocked ones
            # from the rest, and the shop fits both.
            ("type", "=", "consu"),
            ("purchase_ok", "=", True),
        ]
        if category_id:
            domain.append(("categ_id", "child_of", category_id))
        search = (search or "").strip()
        if search:
            domain = expression.AND(
                [
                    domain,
                    [
                        "|",
                        "|",
                        ("name", "ilike", search),
                        ("default_code", "ilike", search),
                        ("barcode", "=", search),
                    ],
                ]
            )
        Product = self.env["product.product"]
        products = Product.search(
            domain, limit=size, offset=(page - 1) * size, order="default_code, name"
        )
        return CatalogPage(
            records=[self._catalog_product(product) for product in products],
            total=Product.search_count(domain),
            page=page,
            page_size=size,
        )

    @facade
    def add_part(
        self,
        repair_id: int,
        product_id: int,
        quantity: PositiveQuantity = 1.0,
        used: bool = False,
    ) -> PartList:
        """Add a part from the catalog to the job; ``used`` records it as
        installed straight away (untracked parts only). See ``_add_part``."""
        repair = self._get_job(repair_id)
        self._check_can_add_part(repair)
        product = self.env["product.product"].browse(product_id).exists()
        if not product:
            raise UserError(_("That part no longer exists."))
        self._add_part(repair, product, quantity, used)
        return self._part_list(repair)

    @facade
    def new_part(
        self,
        repair_id: int,
        name: PartName,
        part_number: Code | None = None,
        quantity: PositiveQuantity = 1.0,
        used: bool = False,
        photos: list[ImageData] | None = None,
        barcode: Code | None = None,
    ) -> PartList:
        """Add a part that isn't in the catalog: by its description and the
        part number off the box or the parts slip, with photos of either, and
        the barcode when it was scanned, so the next scan finds it.

        A barcode or a part number the catalog already has (part numbers on
        letters and digits, the vendors' numbers too) adds that part instead.
        Otherwise the part is created, in the catalog at once so nobody
        creates it twice, at no price and on the office's review list; the
        office gets a message about it, with the photos.
        """
        repair = self._get_job(repair_id)
        self._check_can_add_part(repair)
        name = name.strip()
        part_number = (part_number or "").strip()
        barcode = (barcode or "").strip()
        if not name:
            raise UserError(_("Describe the part."))
        product = self._product_from_barcode(barcode) or self._product_from_part_number(
            part_number
        )
        if product:
            self._add_part(repair, product, quantity, used)
            if photos:
                self._post_shop_message(
                    repair, _("Photos of %s.", product.display_name), photos
                )
            return self._part_list(repair)
        product = (
            self.env["product.product"]
            .sudo()
            .create(
                {
                    "name": name,
                    "default_code": part_number or False,
                    "barcode": barcode or False,
                    "type": "consu",
                    "purchase_ok": True,
                    "sale_ok": True,
                    "list_price": 0.0,
                    "categ_id": self.env.ref(
                        "repair_tech_app.product_category_shop_added"
                    ).id,
                    "tech_to_review": True,
                    "tech_created_uid": self.env.uid,
                }
            )
        )
        product = product.with_env(self.env)
        self._add_part(repair, product, quantity, used, log=False)
        self._post_shop_message(
            repair,
            _(
                "I added a part that wasn't in the catalog: %(qty)s x %(product)s. "
                "It's on the job at no price until it's reviewed.",
                qty=f"{quantity:g}",
                product=product.display_name,
            ),
            photos or [],
        )
        return self._part_list(repair)

    def _check_can_add_part(self, repair):
        if repair.state not in EDITABLE_REPAIR_STATES:
            raise UserError(_("%s is closed; its parts can't change.", repair.name))

    def _product_from_barcode(self, barcode):
        """The part with this barcode. A barcode is unique, archived parts
        included: a new part archived when it was taken off its job comes
        back for review; one the office archived stays archived."""
        if not barcode:
            return self.env["product.product"]
        product = (
            self.env["product.product"]
            .sudo()
            .with_context(active_test=False)
            .search([("barcode", "=", barcode)], limit=1)
        )
        if product and not product.active:
            if not product.tech_created_uid:
                raise UserError(
                    _(
                        "Barcode %(barcode)s is %(product)s, which the office "
                        "archived. Ask the office about it.",
                        barcode=barcode,
                        product=product.display_name,
                    )
                )
            product.write({"active": True, "tech_to_review": True})
        return product.with_env(self.env)

    def _product_from_part_number(self, part_number):
        """The catalog's part with this part number (its own, or a vendor's),
        compared on letters and digits."""
        key = _part_number_key(part_number)
        if not key:
            return self.env["product.product"]
        # Normalised in SQL: no index helps, but the catalog is a few
        # thousand parts and this runs once per new part.
        self.env.cr.execute(
            """
            SELECT id FROM product_product
             WHERE upper(regexp_replace(default_code, '[^0-9A-Za-z]', '', 'g'))
                 = %(key)s
             UNION
            SELECT pp.id FROM product_supplierinfo si
              JOIN product_product pp
                ON pp.id = si.product_id
                OR (si.product_id IS NULL
                    AND pp.product_tmpl_id = si.product_tmpl_id)
             WHERE upper(regexp_replace(si.product_code, '[^0-9A-Za-z]', '', 'g'))
                 = %(key)s
            """,
            {"key": key},
        )
        ids = [row[0] for row in self.env.cr.fetchall()]
        # search, not browse: only the active parts the user can see.
        return self.env["product.product"].search(
            [("id", "in", ids), ("type", "=", "consu"), ("purchase_ok", "=", True)],
            limit=1,
        )

    def _add_part(self, repair, product, quantity, used, log=True):
        """The part on the job as the technician's, used if they say so
        (untracked parts only).

        The part reaches the customer's quote, as core does for any part added
        to a repair - on purpose. It is flagged as added by the technician and
        a note on the order says so, so the service advisor sees what was added
        on top of what the customer approved and decides what to bill.
        """
        move = self.env["stock.move"].create(
            {
                "repair_id": repair.id,
                "repair_line_type": "add",
                "product_id": product.id,
                "product_uom_qty": quantity,
                "product_uom": product.uom_id.id,
                "company_id": repair.company_id.id,
                "tech_added_uid": self.env.uid,
            }
        )
        if log:
            body = _(
                "%(user)s added %(qty)s x %(product)s from the technician app.",
                user=self.env.user.display_name,
                qty=f"{quantity:g}",
                product=product.display_name,
            )
            if repair.sale_order_id:
                body += " " + _(
                    "It was added to quotation %(order)s: review it before invoicing.",
                    order=repair.sale_order_id.name,
                )
            # _message_log, not message_post: the latter wants the author's
            # email address, and a technician without one must still be able
            # to add the part they installed. Nothing is emailed; it is a log
            # note.
            repair._message_log(body=body)
        if used and product.tracking == "none":
            self._set_move_quantity(move, quantity)
        return move

    # ------------------------------------------------------------------
    # Record -> schema
    # ------------------------------------------------------------------

    def _part_list(self, repair):
        return PartList(
            job=self._job_summary(repair),
            parts=[self._part(move) for move in self._job_parts(repair)],
            can_edit=repair.state in EDITABLE_REPAIR_STATES,
        )

    def _part(self, move):
        return Part(
            id=move.id,
            product=self._product(move.product_id),
            quantity_demand=move.product_uom_qty,
            quantity_done=move.quantity,
            picked=move.picked,
            state=move.state,
            state_label=_selection_label(move, "state"),
            available=move.state == "assigned",
            added_by_technician=bool(move.tech_added_uid),
            lots=[Ref(id=lot.id, name=lot.name) for lot in move.move_line_ids.lot_id],
        )

    def _product(self, product):
        return Product(**self._product_values(product))

    def _catalog_product(self, product):
        return CatalogProduct(
            **self._product_values(product), qty_available=product.qty_available
        )

    def _product_values(self, product):
        return {
            "id": product.id,
            # The variant's name without "[code]": the code has its own field.
            "name": product.with_context(display_default_code=False).display_name,
            "default_code": product.default_code or None,
            "barcode": product.barcode or None,
            "tracking": product.tracking,
            "uom": Ref(id=product.uom_id.id, name=product.uom_id.name),
        }
