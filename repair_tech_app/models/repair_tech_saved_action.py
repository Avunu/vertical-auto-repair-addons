# Copyright 2026 Avunu LLC (avu.nu)
# License AGPL-3.0 or later (https://www.gnu.org/licenses/agpl.html).

from datetime import timedelta

from odoo import api, fields, models

# Longer than a device keeps anything it hasn't sent (SAVED_DAYS).
KEEP_DAYS = 60


class RepairTechSavedAction(models.Model):
    """The keys of what the technician app's devices have sent.

    A device whose request landed but whose answer was lost (the server went
    down, the Wi-Fi dropped) sends the same action again. Its key is here by
    then, committed together with what the action did, so it isn't done twice.
    """

    _name = "repair.tech.saved.action"
    _description = "Technician App Saved Action"
    _order = "id desc"
    _rec_name = "key"

    user_id = fields.Many2one(
        "res.users", required=True, index=True, ondelete="cascade"
    )
    key = fields.Char(required=True)
    method = fields.Char(required=True)
    received = fields.Datetime(required=True, index=True)

    _sql_constraints = [
        ("user_key_unique", "unique(user_id, key)", "An action is done once.")
    ]

    @api.model
    def _claim(self, key, method):
        """Record the current user's action; ``False`` if it was done before.

        In SQL for ``ON CONFLICT``: when the same action arrives twice at
        once, the second waits for the first to commit and then either does
        nothing here or fails to serialize, which Odoo retries. A plain
        ``create`` would show the technician a constraint error instead.
        """
        self.env.cr.execute(
            """
            INSERT INTO repair_tech_saved_action (user_id, key, method, received)
            VALUES (%s, %s, %s, now() at time zone 'UTC')
            ON CONFLICT (user_id, key) DO NOTHING
            RETURNING id
            """,
            (self.env.uid, key, method),
        )
        return bool(self.env.cr.fetchone())

    @api.autovacuum
    def _gc_saved_actions(self):
        limit = fields.Datetime.now() - timedelta(days=KEEP_DAYS)
        self.sudo().search([("received", "<", limit)]).unlink()
