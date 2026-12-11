# Copyright 2026 Avunu LLC (avu.nu)
# License AGPL-3.0 or later (https://www.gnu.org/licenses/agpl.html).

from markupsafe import Markup, escape

from odoo import _, models

REPORT = "shop_inspection_report.action_report_shop_inspection"


class FleetVehicleInspection(models.Model):
    _inherit = "fleet.vehicle.inspection"

    def button_confirm(self):
        """A completed inspection shows on its repair order's chatter: a link
        to the inspection, what it found, and the inspection report as it
        stands then, to download."""
        res = super().button_confirm()
        for inspection in self.filtered("repair_id"):
            inspection._shop_log_completed()
        return res

    def _shop_log_completed(self):
        self.ensure_one()
        repair = self.repair_id
        lines = self.inspection_line_ids
        labels = dict(lines._fields["severity"]._description_selection(self.env))
        found = ", ".join(
            f"{labels[severity]}: {count}"
            for severity in ("today", "fail_state", "attention", "future", "good")
            if (
                count := len(
                    lines.filtered(lambda line, s=severity: line.severity == s)
                )
            )
        )
        body = Markup("%s<br/>%s") % (
            escape(_("Inspection %(link)s completed by %(user)s."))
            % {
                "link": self._get_html_link(title=self.display_name),
                "user": self.env.user.display_name,
            },
            found or _("No items graded."),
        )
        # sudo: whoever may complete an inspection may file its report on the
        # order, whatever their rights on reports and attachments.
        content, _type = (
            self.env["ir.actions.report"].sudo()._render_qweb_pdf(REPORT, repair.ids)
        )
        attachment = (
            self.env["ir.attachment"]
            .sudo()
            .create(
                {
                    "name": _("Inspection Report - %s.pdf", repair.name),
                    "raw": content,
                    "mimetype": "application/pdf",
                    "res_model": "repair.order",
                    "res_id": repair.id,
                }
            )
        )
        # _message_log, not message_post: a record of what happened, not a
        # message to anyone, and it needs no author email address.
        repair.sudo()._message_log(body=body, attachment_ids=attachment.ids)
