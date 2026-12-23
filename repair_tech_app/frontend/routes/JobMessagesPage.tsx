/**
 * Copyright 2026 Avunu LLC (avu.nu)
 * License AGPL-3.0 or later (https://www.gnu.org/licenses/agpl.html).
 *
 * A job's conversation with the office: the technician's messages on the
 * right, everyone else's on the left, by day, with photos. What the office
 * logs as a note on the repair order arrives here (and as a push); what the
 * technician sends lands in the office's Inbox. Reading the screen marks the
 * job's messages read. The composer is a plain text area, so the iPad's own
 * dictation and autocorrect work in it as anywhere else.
 */
import {Button} from "@astryxdesign/core/Button";
import {Card} from "@astryxdesign/core/Card";
import {ChatMessage, ChatMessageBubble, ChatMessageList, ChatMessageMetadata, ChatSystemMessage} from "@astryxdesign/core/Chat";
import {EmptyState} from "@astryxdesign/core/EmptyState";
import {HStack} from "@astryxdesign/core/HStack";
import {Lightbox} from "@astryxdesign/core/Lightbox";
import {Link} from "@astryxdesign/core/Link";
import {Text} from "@astryxdesign/core/Text";
import {TextArea} from "@astryxdesign/core/TextArea";
import {Thumbnail} from "@astryxdesign/core/Thumbnail";
import {VStack} from "@astryxdesign/core/VStack";
import * as stylex from "@stylexjs/stylex";
import {useSuspenseQuery} from "@tanstack/react-query";
import {getRouteApi} from "@tanstack/react-router";
import {Fragment, useEffect, useRef, useState} from "react";
import type {Photo, ShopMessage} from "../api/api";
import {useNotify} from "../components/feedback";
import {JobTabs} from "../components/JobTabs";
import {useHref} from "../components/links";
import {Page} from "../components/Page";
import {PhotoButton} from "../components/PhotoButton";
import {PushPrompt} from "../components/PushPrompt";
import {type PendingMessage, pendingMessages, photoUrl} from "../data/pending";
import {facade, useCacheWriter, useFacadeMutation, useSavedActions, useSavedMutation} from "../data/queries";
import {epochMs, formatDay, formatTime, isoDateTime} from "../lib/time";

const route = getRouteApi("/jobs/$jobId/messages");

/** While the screen is open: the office answers in minutes, not seconds. */
const POLL_MS = 15_000;

const styles = stylex.create({
    // Messages are plain text with line breaks; keep them.
    lines: {whiteSpace: "pre-line"},
});

/** The device-local day of a message, "2026-01-05", for the day dividers. */
function localDay(value: string): string {
    const d = new Date(epochMs(value as ShopMessage["date"]));
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}

export function JobMessagesPage() {
    const {jobId} = route.useParams();
    const {data: job} = useSuspenseQuery(facade("job", {repair_id: jobId}));
    const {data: thread} = useSuspenseQuery({...facade("messages", {repair_id: jobId}), refetchInterval: POLL_MS});
    const href = useHref();
    const writeCache = useCacheWriter();
    const waiting = pendingMessages(jobId, useSavedActions());
    const [viewing, setViewing] = useState<number | null>(null);
    const end = useRef<HTMLDivElement>(null);

    const markRead = useFacadeMutation("mark_read", {onSuccess: (result) => writeCache("messages", {repair_id: jobId}, result)});
    // Each unread message is marked read once: a failed attempt isn't retried
    // in a loop, and the next message from the office tries again.
    const lastUnread = thread.messages.findLast((message) => message.unread)?.id ?? 0;
    const markedUpTo = useRef(0);
    useEffect(() => {
        if (lastUnread > markedUpTo.current) {
            markedUpTo.current = lastUnread;
            markRead.mutate({repair_id: jobId});
        }
    }, [lastUnread, jobId, markRead]);

    // Down to the newest message on opening, and whenever one arrives.
    const last = waiting.at(-1)?.key ?? thread.messages.at(-1)?.id;
    useEffect(() => {
        if (last !== undefined) {
            end.current?.scrollIntoView({block: "end"});
        }
    }, [last]);

    const photos: Photo[] = thread.messages.flatMap((message) => message.photos);
    const firstUnread = thread.messages.find((message) => message.unread)?.id;

    return (
        <Page
            title={job.label}
            subtitle={[job.name, job.partner?.name].filter(Boolean).join(" · ")}
            backHref={href({to: "/jobs"})}
            backLabel="My Jobs"
            toolbar={<JobTabs job={job} current="messages" />}
        >
            <VStack gap={4} paddingBlock={4}>
                <PushPrompt />
                <ChatMessageList
                    density="balanced"
                    emptyState={
                        <EmptyState
                            title="No messages yet"
                            description="Ask the office for parts, ask a question, or say how the job is going. Their replies show up here."
                        />
                    }
                >
                    {thread.messages.map((message, index) => {
                        const previous = thread.messages[index - 1];
                        const day = localDay(message.date);
                        const newDay = !previous || localDay(previous.date) !== day;
                        const showName = !message.mine && (newDay || previous?.author !== message.author);
                        return (
                            <Fragment key={message.id}>
                                {newDay ? <ChatSystemMessage variant="divider">{formatDay(day)}</ChatSystemMessage> : null}
                                {message.id === firstUnread ? <ChatSystemMessage>New messages</ChatSystemMessage> : null}
                                <ChatMessage sender={message.mine ? "user" : "assistant"}>
                                    <ChatMessageBubble
                                        {...(showName ? {name: message.from_office ? `${message.author} · Office` : message.author} : {})}
                                        metadata={<ChatMessageMetadata timestamp={formatTime(message.date)} />}
                                    >
                                        <VStack gap={2}>
                                            {message.body ? (
                                                <Text textWrap="pretty" display="block" xstyle={styles.lines}>
                                                    {message.body}
                                                </Text>
                                            ) : null}
                                            {message.photos.length ? (
                                                <HStack gap={2} wrap="wrap">
                                                    {message.photos.map((photo) => (
                                                        <Thumbnail
                                                            key={photo.id}
                                                            src={photo.url}
                                                            alt={photo.name}
                                                            label={photo.name}
                                                            onClick={() => setViewing(photos.findIndex((p) => p.id === photo.id))}
                                                        />
                                                    ))}
                                                </HStack>
                                            ) : null}
                                            {message.files.map((file) => (
                                                <Link key={file.id} href={file.url} target="_blank">
                                                    {file.name}
                                                </Link>
                                            ))}
                                        </VStack>
                                    </ChatMessageBubble>
                                </ChatMessage>
                            </Fragment>
                        );
                    })}
                    {waiting.map((message) => (
                        <WaitingMessage key={message.key} message={message} />
                    ))}
                </ChatMessageList>
                <Composer jobId={jobId} jobLabel={job.label} />
                <div ref={end} />
            </VStack>
            <Lightbox
                isOpen={viewing !== null}
                onOpenChange={(open) => !open && setViewing(null)}
                media={photos.map((photo) => ({src: photo.full_url, alt: photo.name}))}
                index={viewing ?? 0}
                onIndexChange={setViewing}
                hasZoom
            />
        </Page>
    );
}

/** One the office doesn't have yet. */
function WaitingMessage({message}: {message: PendingMessage}) {
    const timestamp = formatTime(isoDateTime(new Date(message.at)));
    return (
        <ChatMessage sender="user">
            <ChatMessageBubble
                metadata={
                    message.refused ? (
                        <ChatMessageMetadata timestamp={timestamp} status="error" />
                    ) : (
                        <ChatMessageMetadata timestamp={timestamp} footer="Waiting to send" />
                    )
                }
            >
                <VStack gap={2}>
                    {message.body ? (
                        <Text textWrap="pretty" display="block" xstyle={styles.lines}>
                            {message.body}
                        </Text>
                    ) : null}
                    {message.photos.length ? (
                        <HStack gap={2} wrap="wrap">
                            {message.photos.map((photo, index) => (
                                // oxlint-disable-next-line react/no-array-index-key -- a sent message's photos don't move
                                <Thumbnail key={index} src={photo} alt={`Photo ${index + 1}`} label={`Photo ${index + 1}`} />
                            ))}
                        </HStack>
                    ) : null}
                </VStack>
            </ChatMessageBubble>
        </ChatMessage>
    );
}

function Composer({jobId, jobLabel}: {jobId: number; jobLabel: string}) {
    const notify = useNotify();
    const [text, setText] = useState("");
    const [photos, setPhotos] = useState<{key: string; image: string; name: string}[]>([]);
    const post = useSavedMutation("post_message", {
        onError: notify.failed,
        onSuccess: ({sent}) => {
            setText("");
            setPhotos([]);
            if (sent) {
                notify.done("Sent to the office.");
            } else {
                notify.saved();
            }
        },
    });
    const canSend = text.trim().length > 0 || photos.length > 0;
    return (
        <Card>
            <VStack gap={3}>
                <TextArea
                    label="Message the office"
                    value={text}
                    onChange={setText}
                    rows={3}
                    placeholder="Parts to order, a question, how it's going…"
                />
                {photos.length ? (
                    <HStack gap={2} wrap="wrap">
                        {photos.map((photo) => (
                            <Thumbnail
                                key={photo.key}
                                src={photoUrl(photo.image)}
                                alt={photo.name}
                                label={photo.name}
                                onRemove={() => setPhotos((current) => current.filter((other) => other.key !== photo.key))}
                            />
                        ))}
                    </HStack>
                ) : null}
                <HStack gap={2} hAlign="between">
                    <PhotoButton
                        onPhoto={async (image, name) => {
                            setPhotos((current) => [...current, {key: crypto.randomUUID(), image, name}]);
                        }}
                    />
                    <Button
                        label="Send"
                        variant="primary"
                        isDisabled={!canSend}
                        isLoading={post.isPending}
                        onClick={() =>
                            post.mutate({
                                params: {repair_id: jobId, body: text, photos: photos.map((photo) => photo.image)},
                                label: `Message on ${jobLabel}`,
                            })
                        }
                    />
                </HStack>
            </VStack>
        </Card>
    );
}
