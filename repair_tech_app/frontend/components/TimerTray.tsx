/**
 * Copyright 2026 Avunu LLC (avu.nu)
 * License AGPL-3.0 or later (https://www.gnu.org/licenses/agpl.html).
 *
 * The timer tray: a bar along the bottom of every screen while the
 * technician has timers open, the running one with its Pause and Stop, and
 * a sheet with every open timer as a card - pause it, resume it (which
 * pauses whatever else runs), stop it, open its job, or send a note to the
 * job without leaving the screen they're on.
 *
 * One timer runs at a time; the rest wait paused, their time logged. Stop
 * logs the time and takes the timer out of the tray.
 */
import {BottomSheet} from "@astryxdesign/core/BottomSheet";
import {Button} from "@astryxdesign/core/Button";
import {Card} from "@astryxdesign/core/Card";
import {Heading} from "@astryxdesign/core/Heading";
import {HStack} from "@astryxdesign/core/HStack";
import {Icon} from "@astryxdesign/core/Icon";
import {IconButton} from "@astryxdesign/core/IconButton";
import {LayoutFooter} from "@astryxdesign/core/Layout";
import {StackItem} from "@astryxdesign/core/Stack";
import {StatusDot} from "@astryxdesign/core/StatusDot";
import {Text} from "@astryxdesign/core/Text";
import {TextArea} from "@astryxdesign/core/TextArea";
import {Timer} from "@astryxdesign/core/Timer";
import {VStack} from "@astryxdesign/core/VStack";
import {ChatBubbleLeftEllipsisIcon, ChevronUpIcon, PauseIcon, PlayIcon} from "@heroicons/react/24/solid";
import {useState} from "react";
import type {TrayTimer} from "../api/api";
import {useSavedMutation} from "../data/queries";
import {epochMs, formatClock, formatHours} from "../lib/time";
import {useNotify} from "./feedback";
import {useHref} from "./links";

const timerAction = (verb: string, timer: TrayTimer) => ({
    params: {repair_id: timer.repair_id, service_id: timer.service_id},
    label: `${verb} ${timer.service_name} on ${timer.job_label}`,
    timer: {
        job_name: timer.job_name,
        job_label: timer.job_label,
        service_name: timer.service_name,
        logged_hours: timer.logged_hours,
        estimated_hours: timer.estimated_hours,
    },
});

/** Whether this mutation is working on this timer. */
const pending = (mutation: {isPending: boolean; variables?: {params: {service_id: number}} | undefined}, timer: TrayTimer) =>
    mutation.isPending && mutation.variables?.params.service_id === timer.service_id;

/** Pause, resume and stop, with or without the server. */
function useTimerActions() {
    const notify = useNotify();
    const resume = useSavedMutation("timer_start", {
        onError: notify.failed,
        onSuccess: (outcome, {params}) => {
            if (!outcome.sent) {
                notify.saved();
                return;
            }
            const {result} = outcome;
            if (!result) {
                return;
            }
            const service = result.job.services.find((s) => s.id === params.service_id);
            const parts = [`Resumed ${service?.name ?? "the timer"}.`];
            if (result.stopped) {
                parts.push(`Paused ${result.stopped.service_name} on ${result.stopped.job_label}.`);
            }
            if (result.clocked_in) {
                parts.push("You're clocked in for the day; clock out when you leave.");
            }
            notify.done(parts.join(" "));
        },
    });
    const pause = useSavedMutation("timer_pause", {
        onError: notify.failed,
        onSuccess: ({sent}) => (sent ? undefined : notify.saved()),
    });
    const stop = useSavedMutation("timer_stop", {
        onError: notify.failed,
        onSuccess: ({sent}, {timer}) => (sent ? notify.done(`Stopped ${timer?.service_name ?? "the timer"}.`) : notify.saved()),
    });
    return {
        resume: (timer: TrayTimer) => resume.mutate(timerAction("Resume", timer)),
        pause: (timer: TrayTimer) => pause.mutate(timerAction("Pause", timer)),
        stop: (timer: TrayTimer) =>
            stop.mutate(timerAction("Stop", timer)),
        isResuming: (timer: TrayTimer) => pending(resume, timer),
        isPausing: (timer: TrayTimer) => pending(pause, timer),
        isStopping: (timer: TrayTimer) => pending(stop, timer),
        isBusy: resume.isPending || pause.isPending || stop.isPending,
    };
}

/** The technician's whole time on the service, ticking while it runs. */
function Elapsed({timer, type}: {timer: TrayTimer; type: "large" | "display-3"}) {
    return timer.running && timer.started_at ? (
        <Timer startTime={epochMs(timer.started_at) - timer.logged_hours * 3_600_000} format="clock" type={type} color="primary" />
    ) : (
        <Text type={type} color="secondary" hasTabularNumbers>
            {formatClock(timer.logged_hours)}
        </Text>
    );
}

export function TimerTray({timers}: {timers: TrayTimer[]}) {
    const [isOpen, setIsOpen] = useState(false);
    const actions = useTimerActions();
    const running = timers.find((timer) => timer.running);
    const paused = timers.length - (running ? 1 : 0);
    const latest = running ?? timers[0];
    if (!latest) {
        return null;
    }
    return (
        <LayoutFooter hasDivider label="Timers" padding={2}>
            <HStack gap={3} vAlign="center" {...(running ? {"data-running-timer": ""} : {})}>
                <StatusDot
                    variant={running ? "success" : "neutral"}
                    label={running ? "Timer running" : "Timers paused"}
                    isPulsing={running !== undefined}
                />
                <Elapsed timer={latest} type="large" />
                <StackItem size="fill">
                    <VStack gap={0}>
                        <Text weight="semibold" maxLines={1}>
                            {latest.service_name}
                        </Text>
                        <Text type="supporting" maxLines={1}>
                            {running ? latest.job_label : `Paused · ${latest.job_label}`}
                        </Text>
                    </VStack>
                </StackItem>
                {running ? (
                    <>
                        <IconButton
                            label="Pause timer"
                            icon={<Icon icon={PauseIcon} />}
                            variant="secondary"
                            isLoading={actions.isPausing(running)}
                            isDisabled={actions.isBusy}
                            onClick={() => actions.pause(running)}
                        />
                        <IconButton
                            label="Stop timer"
                            icon={<Icon icon="stop" />}
                            variant="destructive"
                            isLoading={actions.isStopping(running)}
                            isDisabled={actions.isBusy}
                            onClick={() => actions.stop(running)}
                        />
                    </>
                ) : (
                    <IconButton
                        label={`Resume ${latest.service_name}`}
                        icon={<Icon icon={PlayIcon} />}
                        variant="primary"
                        isLoading={actions.isResuming(latest)}
                        isDisabled={actions.isBusy}
                        onClick={() => actions.resume(latest)}
                    />
                )}
                <Button
                    label={paused > 0 && running ? `Timers · ${paused} paused` : "Timers"}
                    variant="ghost"
                    icon={<Icon icon={ChevronUpIcon} />}
                    onClick={() => setIsOpen(true)}
                />
            </HStack>
            <BottomSheet isOpen={isOpen} onOpenChange={setIsOpen} label="Your timers" height="tall" snapPoints={[0.5]} padding={4}>
                <VStack gap={3}>
                    <Heading level={2}>Your timers</Heading>
                    {timers.map((timer) => (
                        <TimerCard key={timer.service_id} timer={timer} actions={actions} onOpenJob={() => setIsOpen(false)} />
                    ))}
                </VStack>
            </BottomSheet>
        </LayoutFooter>
    );
}

function TimerCard({
    timer,
    actions,
    onOpenJob,
}: {
    timer: TrayTimer;
    actions: ReturnType<typeof useTimerActions>;
    onOpenJob: () => void;
}) {
    const href = useHref();
    const notify = useNotify();
    const [isNoting, setIsNoting] = useState(false);
    const [note, setNote] = useState("");
    const addNote = useSavedMutation("add_note", {
        onError: notify.failed,
        onSuccess: ({sent}) => {
            setNote("");
            setIsNoting(false);
            if (sent) {
                notify.done(`Sent to the office about ${timer.job_label}.`);
            } else {
                notify.saved();
            }
        },
    });
    const over = timer.estimated_hours > 0 && timer.logged_hours > timer.estimated_hours;

    return (
        <Card elevation={timer.running ? "med" : "none"} variant={timer.running ? "default" : "muted"}>
            <VStack gap={3}>
                <HStack gap={3} vAlign="start">
                    <StackItem size="fill">
                        <VStack gap={0.5}>
                            <HStack gap={2} vAlign="center">
                                <StatusDot
                                    variant={timer.running ? "success" : "neutral"}
                                    label={timer.running ? "Running" : "Paused"}
                                    isPulsing={timer.running}
                                />
                                <Heading level={3} maxLines={1}>
                                    {timer.service_name}
                                </Heading>
                            </HStack>
                            <Text type="supporting" maxLines={1}>
                                {`${timer.job_label} · ${timer.job_name}`}
                            </Text>
                        </VStack>
                    </StackItem>
                    <VStack gap={0} hAlign="end">
                        <Elapsed timer={timer} type="display-3" />
                        {timer.estimated_hours > 0 ? (
                            <Text type="supporting" color={over ? "accent" : "secondary"} hasTabularNumbers>
                                {`Estimate ${formatHours(timer.estimated_hours)}`}
                            </Text>
                        ) : null}
                    </VStack>
                </HStack>
                <HStack gap={2} vAlign="center" wrap="wrap">
                    {timer.running ? (
                        <Button
                            label="Pause"
                            variant="secondary"
                            size="lg"
                            icon={<Icon icon={PauseIcon} />}
                            isLoading={actions.isPausing(timer)}
                            isDisabled={actions.isBusy}
                            onClick={() => actions.pause(timer)}
                        />
                    ) : (
                        <Button
                            label="Resume"
                            variant="primary"
                            size="lg"
                            icon={<Icon icon={PlayIcon} />}
                            isLoading={actions.isResuming(timer)}
                            isDisabled={actions.isBusy}
                            onClick={() => actions.resume(timer)}
                        />
                    )}
                    <Button
                        label="Stop"
                        variant="destructive"
                        size="lg"
                        icon={<Icon icon="stop" />}
                        isLoading={actions.isStopping(timer)}
                        isDisabled={actions.isBusy}
                        onClick={() => actions.stop(timer)}
                    />
                    <StackItem size="fill" />
                    <Button
                        label="Message office"
                        variant={isNoting ? "secondary" : "ghost"}
                        size="lg"
                        icon={<Icon icon={ChatBubbleLeftEllipsisIcon} />}
                        onClick={() => setIsNoting(!isNoting)}
                    />
                    <Button
                        label="Open job"
                        variant="ghost"
                        size="lg"
                        icon={<Icon icon="chevronRight" />}
                        href={href({to: "/jobs/$jobId", params: {jobId: timer.repair_id}})}
                        onClick={onOpenJob}
                    />
                </HStack>
                {isNoting ? (
                    <VStack gap={2}>
                        <TextArea
                            label={`Message the office about ${timer.job_name}`}
                            value={note}
                            onChange={setNote}
                            rows={3}
                            placeholder="Parts to order, a question, how it's going…"
                        />
                        <HStack gap={2} hAlign="end">
                            <Button label="Cancel" variant="ghost" onClick={() => (setIsNoting(false), setNote(""))} />
                            <Button
                                label="Send"
                                variant="primary"
                                isDisabled={!note.trim()}
                                isLoading={addNote.isPending}
                                onClick={() => addNote.mutate({params: {repair_id: timer.repair_id, note}, label: `Message on ${timer.job_label}`})}
                            />
                        </HStack>
                    </VStack>
                ) : null}
            </VStack>
        </Card>
    );
}
