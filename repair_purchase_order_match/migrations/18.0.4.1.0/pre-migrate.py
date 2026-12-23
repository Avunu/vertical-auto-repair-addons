# Copyright 2026 Avunu LLC (avu.nu)
# License AGPL-3.0 or later (https://www.gnu.org/licenses/agpl.html).
from odoo import SUPERUSER_ID, api

VIEW = (
    "repair_purchase_order_match."
    "res_config_settings_view_form_repair_purchase_order_match"
)


def migrate(cr, version):
    """Delete the settings view of the TypeSafe key, whose field is gone.

    Odoo deletes the records a module no longer has at the end of the update.
    Before that, the next module with a settings view of its own has the whole
    form checked, this view included, and the update fails.
    """
    env = api.Environment(cr, SUPERUSER_ID, {})
    view = env.ref(VIEW, raise_if_not_found=False)
    if view:
        view.unlink()
