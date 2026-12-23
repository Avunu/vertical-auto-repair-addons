/* Copyright 2026 Avunu LLC (avu.nu)
 * License AGPL-3.0 or later (https://www.gnu.org/licenses/agpl.html). */
import {Component, useRef, useState} from "@odoo/owl";
import {Dialog} from "@web/core/dialog/dialog";
import {_t} from "@web/core/l10n/translation";
import {evaluateBooleanExpr} from "@web/core/py_js/py";
import {registry} from "@web/core/registry";
import {useAutofocus, useService} from "@web/core/utils/hooks";
import {ListTextField, listTextField} from "@web/views/fields/text/text_field";

/** A service's description with room to write: the table's cell shows it in a
 * narrow column. Plain text, as the quotation and the invoice print it. */
export class ServiceDescriptionDialog extends Component {
    static template = "repair_service_workflow.ServiceDescriptionDialog";
    static components = {Dialog};
    static props = {
        close: Function,
        title: String,
        value: String,
        readonly: Boolean,
        save: Function,
    };

    setup() {
        this.textarea = useRef("autofocus");
        this.state = useState({value: this.props.value});
        useAutofocus({selectAll: false});
    }

    async onSave() {
        await this.props.save(this.state.value.trim());
        this.props.close();
    }

    onKeydown(ev) {
        // Enter is a new line here; with Ctrl or Cmd it saves.
        if (ev.key === "Enter" && (ev.ctrlKey || ev.metaKey) && this.canSave) {
            ev.preventDefault();
            this.onSave();
        }
    }

    get canSave() {
        return !this.props.readonly && Boolean(this.state.value.trim());
    }
}

/** The description in the Services table, with a button that opens it in the
 * dialog. The change goes to the row, and is saved with the repair order. */
export class ServiceDescriptionField extends ListTextField {
    static template = "repair_service_workflow.ServiceDescriptionField";
    static props = {
        ...ListTextField.props,
        readonlyExpr: {type: String, optional: true},
    };

    setup() {
        super.setup();
        this.dialog = useService("dialog");
    }

    /** Whether it may be changed at all. `props.readonly` is also true for
     * every row but the one being edited. */
    get isLocked() {
        const {record, readonlyExpr} = this.props;
        return evaluateBooleanExpr(readonlyExpr, record.evalContextWithVirtualIds);
    }

    get buttonLabel() {
        return this.isLocked ? _t("Read the description") : _t("Edit the description");
    }

    openDialog() {
        const {record, name} = this.props;
        this.dialog.add(ServiceDescriptionDialog, {
            title: record.data.product_id?.[1] || _t("Description"),
            value: record.data[name] || "",
            readonly: this.isLocked,
            save: (value) => record.update({[name]: value}),
        });
    }
}

export const serviceDescriptionField = {
    ...listTextField,
    component: ServiceDescriptionField,
    displayName: _t("Service Description"),
    supportedTypes: ["text"],
    extractProps: (fieldInfo, dynamicInfo) => ({
        ...listTextField.extractProps(fieldInfo, dynamicInfo),
        readonlyExpr: fieldInfo.readonly || "False",
    }),
};

registry.category("fields").add("service_description", serviceDescriptionField);
