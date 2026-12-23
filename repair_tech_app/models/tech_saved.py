# Copyright 2026 Avunu LLC (avu.nu)
# License AGPL-3.0 or later (https://www.gnu.org/licenses/agpl.html).

from datetime import timedelta
from typing import Annotated, Any, Literal

from pydantic import Field

from odoo import _, fields, models
from odoo.exceptions import UserError

from odoo.addons.repair_tech_api.facade import facade

from ..schemas import Performed
from .repair_tech_app import SAVED_AT

# How late an action may still arrive. Past it, back-dating time on a job is
# the office's call, not a queue's.
SAVED_DAYS = 7

ActionKey = Annotated[str, Field(min_length=16, max_length=64)]
SecondsAgo = Annotated[int, Field(ge=0)]
# What a device may save and send later: each is complete in itself, and is
# still right to do some hours after the technician did it.
SavedMethod = Literal[
    "add_note",
    "add_photo",
    "clock_toggle",
    "post_message",
    "timer_pause",
    "timer_start",
    "timer_stop",
]


# One facade model, split by screen across files on purpose.
class RepairTechApp(models.AbstractModel):
    """What the technician did, sent now or once the server is back."""

    _inherit = "repair.tech.app"  # pylint: disable=consider-merging-classes-inherited

    @facade
    def perform(
        self,
        key: ActionKey,
        uid: int,
        method: SavedMethod,
        params: dict[str, Any],
        seconds_ago: SecondsAgo = 0,
    ) -> Performed:
        """Do what the technician did on the device ``seconds_ago``, as of
        then, once: the same ``key`` again does nothing.

        An age rather than a time, so a tablet whose clock is wrong still
        logs the right hours. ``uid`` is who did it: on a shared tablet
        someone else may be signed in by the time it is sent, and it isn't
        theirs to send.
        """
        if uid != self.env.uid:
            return Performed(status="other_user", result=None)
        if not self.env["repair.tech.saved.action"]._claim(key, method):
            return Performed(status="repeated", result=None)
        app = self
        if seconds_ago:
            if seconds_ago > SAVED_DAYS * 86400:
                raise UserError(
                    _(
                        "This was saved more than %s days ago, too late to "
                        "send. Ask the office to enter it.",
                        SAVED_DAYS,
                    )
                )
            at = fields.Datetime.now() - timedelta(seconds=seconds_ago)
            app = self.with_context(**{SAVED_AT: at})
        return Performed(status="done", result=getattr(app, method)(**params))
