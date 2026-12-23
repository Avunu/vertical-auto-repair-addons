/**
 * Copyright 2026 Avunu LLC (avu.nu)
 * License AGPL-3.0 or later (https://www.gnu.org/licenses/agpl.html).
 *
 * What this device still has to tell the server, and what the server
 * refused: the banner across the top, and the sheet it opens.
 */
import {Banner} from "@astryxdesign/core/Banner";
import {BottomSheet} from "@astryxdesign/core/BottomSheet";
import {Button} from "@astryxdesign/core/Button";
import {Heading} from "@astryxdesign/core/Heading";
import {HStack} from "@astryxdesign/core/HStack";
import {List, ListItem} from "@astryxdesign/core/List";
import {Text} from "@astryxdesign/core/Text";
import {VStack} from "@astryxdesign/core/VStack";
import {useState} from "react";
import type {SavedAction} from "../data/outbox";
import {outbox, useReachable, useSavedActions} from "../data/queries";
import {useOnline} from "../lib/device";
import {formatDay, formatTime, isoDateTime, toLocalInput} from "../lib/time";

const changes = (count: number): string => (count === 1 ? "1 change" : `${count} changes`);

/** Offline, waiting to send, or refused; nothing when all is well. */
export function SavedChangesBanner() {
    const actions = useSavedActions();
    const online = useOnline();
    const reachable = useReachable();
    const [isOpen, setIsOpen] = useState(false);
    const refused = actions.filter((action) => action.state === "refused");
    // One still on its first attempt is the ordinary case, not news.
    const waiting = actions.filter((action) => action.state === "waiting" && action.late);
    const down = !online || !reachable;
    if (!down && refused.length === 0 && waiting.length === 0) {
        return null;
    }
    const show = refused.length || waiting.length ? <Button label="Show" size="sm" onClick={() => setIsOpen(true)} /> : undefined;
    return (
        <>
            {refused.length > 0 ? (
                <Banner
                    status="error"
                    container="section"
                    title={`${changes(refused.length)} couldn't be saved to the office`}
                    description="Look at what happened, then try again or discard."
                    endContent={show}
                />
            ) : down ? (
                <Banner
                    status="warning"
                    container="section"
                    title={online ? "The server isn't answering" : "Offline"}
                    description={
                        waiting.length
                            ? `${changes(waiting.length)} saved on this device, to send when it's back. Messages, photos and timers keep working.`
                            : "Showing what this device last saw. Messages, photos and timers keep working, and are sent when it's back."
                    }
                    endContent={show}
                />
            ) : (
                <Banner status="info" container="section" title={`Sending ${changes(waiting.length)} saved on this device…`} endContent={show} />
            )}
            <BottomSheet isOpen={isOpen} onOpenChange={setIsOpen} label="Saved on this device" height="tall" padding={4}>
                <VStack gap={3}>
                    <Heading level={2}>Saved on this device</Heading>
                    {refused.length + waiting.length === 0 ? <Text type="supporting">Everything has been sent.</Text> : null}
                    <List hasDividers edge="flush">
                        {[...refused, ...waiting].map((action) => (
                            <ListItem
                                key={action.key}
                                itemKey={action.key}
                                label={action.label}
                                description={<Description action={action} />}
                                endContent={action.state === "refused" ? <Refused action={action} /> : <Text type="supporting">Waiting</Text>}
                            />
                        ))}
                    </List>
                </VStack>
            </BottomSheet>
        </>
    );
}

/** Its own words, so that a refused message can still be read and retyped. */
function written(action: SavedAction): string {
    if (action.method === "post_message") {
        const photos = action.params.photos?.length ?? 0;
        return [action.params.body, photos ? (photos === 1 ? "1 photo" : `${photos} photos`) : ""].filter(Boolean).join(" · ");
    }
    return action.method === "add_note" ? action.params.note : "";
}

function Description({action}: {action: SavedAction}) {
    const at = isoDateTime(new Date(action.at));
    const text = written(action);
    return (
        <VStack gap={0.5}>
            <Text type="supporting">{`${formatDay(toLocalInput(at).slice(0, 10))}, ${formatTime(at)}`}</Text>
            {text ? <Text textWrap="pretty">{text}</Text> : null}
            {action.reason ? <Text color="accent">{action.reason}</Text> : null}
        </VStack>
    );
}

function Refused({action}: {action: SavedAction}) {
    return (
        <HStack gap={2}>
            <Button label="Try again" size="sm" onClick={() => void outbox.retry(action.key)} />
            <Button label="Discard" size="sm" variant="destructive" onClick={() => void outbox.discard(action.key)} />
        </HStack>
    );
}
