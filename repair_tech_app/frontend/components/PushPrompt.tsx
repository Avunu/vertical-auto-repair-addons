/**
 * Copyright 2026 Avunu LLC (avu.nu)
 * License AGPL-3.0 or later (https://www.gnu.org/licenses/agpl.html).
 *
 * Asks once per device to turn notifications on, and says why it can't be
 * when the device won't: blocked in Settings, or not opened from the Home
 * Screen (iOS only pushes to an installed app).
 */
import {Banner} from "@astryxdesign/core/Banner";
import {Button} from "@astryxdesign/core/Button";
import {useState} from "react";
import {usePush} from "../lib/push";
import {useNotify} from "./feedback";

export function PushPrompt() {
    const {state, enable} = usePush();
    const notify = useNotify();
    const [busy, setBusy] = useState(false);
    if (state === "on") {
        return null;
    }
    if (state === "unsupported") {
        return (
            <Banner
                status="info"
                container="section"
                title="Notifications need the installed app"
                description="Open the app from its Home Screen icon to get a notification when the office replies."
            />
        );
    }
    if (state === "denied") {
        return (
            <Banner
                status="warning"
                container="section"
                title="Notifications are off"
                description="They're blocked for this app. Turn them on in the device's Settings, under Notifications."
            />
        );
    }
    return (
        <Banner
            status="info"
            container="section"
            title="Get a notification when the office replies"
            endContent={
                <Button
                    label="Turn on notifications"
                    variant="primary"
                    size="sm"
                    isLoading={busy}
                    onClick={() => {
                        setBusy(true);
                        enable()
                            .then(() => notify.done("Notifications are on."))
                            .catch(notify.failed)
                            .finally(() => setBusy(false));
                    }}
                />
            }
        />
    );
}
