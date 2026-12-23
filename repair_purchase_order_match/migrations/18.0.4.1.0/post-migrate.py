# Copyright 2026 Avunu LLC (avu.nu)
# License AGPL-3.0 or later (https://www.gnu.org/licenses/agpl.html).
from odoo import SUPERUSER_ID, api

PARAM = "repair_purchase_order_match.typesafe_api_key"


def migrate(cr, version):
    """The TypeSafe key moves from this module's setting to MuK AI's TypeSafe
    provider, unless that has one already."""
    env = api.Environment(cr, SUPERUSER_ID, {})
    params = env["ir.config_parameter"]
    key = params.get_param(PARAM)
    provider = env.ref("muk_ai_decision.provider_typesafe", raise_if_not_found=False)
    if key and provider and not provider.api_key:
        provider.api_key = key
    if key and provider:
        params.search([("key", "=", PARAM)]).unlink()
