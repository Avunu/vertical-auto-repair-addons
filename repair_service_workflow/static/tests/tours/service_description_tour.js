/* Copyright 2026 Avunu LLC (avu.nu)
 * License AGPL-3.0 or later (https://www.gnu.org/licenses/agpl.html). */
import {registry} from "@web/core/registry";
import {stepUtils} from "@web_tour/tour_service/tour_utils";

const SERVICES = ".o_field_widget[name='repair_service_ids']";
const servicesTab = {
    content: "Open the Services tab",
    trigger: ".o_form_view .o_notebook .nav-link:contains('Services')",
    run: "click",
};

registry.category("web_tour.tours").add("repair_service_description_tour", {
    steps: () => [
        servicesTab,
        {
            content: "Open the description without editing the row first",
            trigger: `${SERVICES} .o_data_row:contains('Tour Labor') .o_service_description_open`,
            run: "click",
        },
        {
            content: "It has the description as it is; write over it",
            trigger: ".modal:contains('Tour Labor') .o_service_description_text",
            // A function: a step's text can't hold line breaks.
            run: (helpers) =>
                helpers.edit("Tour Labor\nReplaced both front rotors\nRoad tested"),
        },
        {
            content: "Done",
            trigger: ".modal .o_service_description_save:enabled",
            run: "click",
        },
        {
            content: "The row has it, and the repair order is still open",
            trigger: `body:not(:has(.modal)) ${SERVICES} .o_data_row:contains('Replaced both front rotors')`,
        },
        ...stepUtils.saveForm(),
    ],
});

registry.category("web_tour.tours").add("repair_service_description_locked_tour", {
    steps: () => [
        servicesTab,
        {
            content: "On a finished repair it can still be read in full",
            trigger: `${SERVICES} .o_data_row:contains('Tour Labor') .o_service_description_open`,
            run: "click",
        },
        {
            content: "And not changed",
            trigger:
                ".modal:not(:has(.o_service_description_save)) .o_service_description_text[readonly]",
        },
        {
            content: "Close it",
            trigger: ".modal .modal-footer button:contains('Close')",
            run: "click",
        },
        {
            content: "Back on the repair order",
            trigger: "body:not(:has(.modal)) .o_form_view",
        },
    ],
});
