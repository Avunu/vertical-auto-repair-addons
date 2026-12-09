/**
 * Copyright 2026 Avunu LLC (avu.nu)
 * License AGPL-3.0 or later (https://www.gnu.org/licenses/agpl.html).
 *
 * Every job the technician talks to the office about, the latest first, with
 * what's unread; each opens the job's conversation.
 */
import {Badge} from "@astryxdesign/core/Badge";
import {EmptyState} from "@astryxdesign/core/EmptyState";
import {HStack} from "@astryxdesign/core/HStack";
import {List, ListItem} from "@astryxdesign/core/List";
import {Text} from "@astryxdesign/core/Text";
import {VStack} from "@astryxdesign/core/VStack";
import {useSuspenseQuery} from "@tanstack/react-query";
import type {ShopMessage} from "../api/api";
import {useHref} from "../components/links";
import {Page} from "../components/Page";
import {PushPrompt} from "../components/PushPrompt";
import {facade} from "../data/queries";
import {formatDay, formatTime} from "../lib/time";

/** Today's messages by their time, older ones by their day. */
function when(message: ShopMessage): string {
    const date = new Date(message.date);
    const day = `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(date.getDate()).padStart(2, "0")}`;
    return date.toDateString() === new Date().toDateString() ? formatTime(message.date) : formatDay(day);
}

function preview(message: ShopMessage): string {
    const what = message.body || (message.photos.length ? "Photo" : "File");
    return `${message.mine ? "You" : message.author}: ${what}`;
}

export function MessagesPage() {
    const {data: inbox} = useSuspenseQuery(facade("inbox", {}));
    const href = useHref();
    return (
        <Page title="Messages" subtitle="With the office, job by job">
            <VStack gap={4} paddingBlock={4}>
                <PushPrompt />
                {inbox.conversations.length === 0 ? (
                    <EmptyState
                        title="No messages yet"
                        description="Open a job and use its Messages tab to ask the office for parts or tell them how it's going."
                    />
                ) : (
                    <List hasDividers>
                        {inbox.conversations.map((conversation) => (
                            <ListItem
                                key={conversation.job_id}
                                label={conversation.job_label}
                                description={
                                    <Text type="supporting" maxLines={2}>
                                        {preview(conversation.last)}
                                    </Text>
                                }
                                endContent={
                                    <HStack gap={2} vAlign="center">
                                        <Text type="supporting" hasTabularNumbers>
                                            {when(conversation.last)}
                                        </Text>
                                        {conversation.unread ? <Badge label={String(conversation.unread)} variant="red" /> : null}
                                    </HStack>
                                }
                                href={href({to: "/jobs/$jobId/messages", params: {jobId: conversation.job_id}})}
                            />
                        ))}
                    </List>
                )}
            </VStack>
        </Page>
    );
}
