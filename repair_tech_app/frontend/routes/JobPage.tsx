/**
 * Copyright 2026 Avunu LLC (avu.nu)
 * License AGPL-3.0 or later (https://www.gnu.org/licenses/agpl.html).
 *
 * The job hub: what the customer said, the services with their timers, the
 * way to the job's messages with the office, and the vehicle. Start and finish the repair from its header.
 */
import {AlertDialog} from "@astryxdesign/core/AlertDialog";
import {Badge} from "@astryxdesign/core/Badge";
import {Button} from "@astryxdesign/core/Button";
import {Card} from "@astryxdesign/core/Card";
import {EmptyState} from "@astryxdesign/core/EmptyState";
import {Heading} from "@astryxdesign/core/Heading";
import {HStack} from "@astryxdesign/core/HStack";
import {Icon} from "@astryxdesign/core/Icon";
import {List, ListItem} from "@astryxdesign/core/List";
import {MetadataList, MetadataListItem} from "@astryxdesign/core/MetadataList";
import {Text} from "@astryxdesign/core/Text";
import {Timer} from "@astryxdesign/core/Timer";
import {VStack} from "@astryxdesign/core/VStack";
import {Grid} from "@astryxdesign/core/Grid";
import {PauseIcon, PlayIcon} from "@heroicons/react/24/solid";
import * as stylex from "@stylexjs/stylex";
import {useSuspenseQuery} from "@tanstack/react-query";
import {getRouteApi} from "@tanstack/react-router";
import {useState} from "react";
import type {JobDetail, Service} from "../api/api";
import {useNotify} from "../components/feedback";
import {JobTabs} from "../components/JobTabs";
import {useHref} from "../components/links";
import {Page} from "../components/Page";
import {withPendingJob} from "../data/pending";
import {facade, useCacheWriter, useFacadeMutation, useSavedActions, useSavedMutation} from "../data/queries";
import {STATE_BADGE} from "../lib/jobs";
import {epochMs, formatHours} from "../lib/time";

const route = getRouteApi("/jobs/$jobId");

const styles = stylex.create({
    // Notes are plain text with line breaks; keep them.
    lines: {whiteSpace: "pre-line"},
});

export function JobPage() {
    const {jobId} = route.useParams();
    const {data} = useSuspenseQuery(facade("job", {repair_id: jobId}));
    const job = withPendingJob(data, useSavedActions());
    const href = useHref();
    const writeCache = useCacheWriter();
    const notify = useNotify();
    const [confirmFinish, setConfirmFinish] = useState(false);
    const keep = (result: JobDetail): void => writeCache("job", {repair_id: jobId}, result);

    const start = useFacadeMutation("start_repair", {onSuccess: (result) => (keep(result), notify.done("Repair started."))});
    const finish = useFacadeMutation("finish", {
        onSuccess: (result) => {
            keep(result);
            setConfirmFinish(false);
            notify.done(`${result.name} is finished.`);
        },
    });

    return (
        <Page
            title={job.label}
            subtitle={[job.name, job.partner?.name].filter(Boolean).join(" · ")}
            backHref={href({to: "/jobs"})}
            backLabel="My Jobs"
            actions={
                <>
                    {job.stage ? <Badge label={job.stage.name} variant="blue" /> : <Badge label={job.state_label} variant={STATE_BADGE[job.state]} />}
                    {job.can_start ? (
                        <Button
                            label="Start repair"
                            variant="primary"
                            isLoading={start.isPending}
                            onClick={() => start.mutate({repair_id: job.id}, {onError: notify.failed})}
                        />
                    ) : null}
                    {job.can_finish ? <Button label="Finish" variant="primary" onClick={() => setConfirmFinish(true)} /> : null}
                </>
            }
            toolbar={<JobTabs job={job} current="overview" />}
        >
            <VStack gap={4} paddingBlock={4}>
                {job.customer_concern || job.repair_request ? (
                    <Card>
                        <VStack gap={2}>
                            <Heading level={2}>Concern</Heading>
                            {job.customer_concern ? <Text textWrap="pretty">{job.customer_concern}</Text> : null}
                            {job.repair_request ? <Text type="supporting">{job.repair_request}</Text> : null}
                        </VStack>
                    </Card>
                ) : null}
                <Services job={job} />
                <Grid columns={{minWidth: 320, max: 2}} gap={4}>
                    <Messages job={job} />
                    <VehicleCard job={job} />
                </Grid>
            </VStack>
            <AlertDialog
                isOpen={confirmFinish}
                onOpenChange={setConfirmFinish}
                title={`Finish ${job.name}?`}
                description={
                    job.timer_running
                        ? "Your timer on this job stops, and the job is marked repaired. You can still add notes."
                        : "The job is marked repaired. It stays under Recently finished for two weeks, so you can still add notes."
                }
                actionLabel="Finish"
                actionVariant="primary"
                isActionLoading={finish.isPending}
                onAction={() => finish.mutate({repair_id: job.id}, {onError: notify.failed})}
            />
        </Page>
    );
}

function Services({job}: {job: JobDetail}) {
    const notify = useNotify();
    const start = useSavedMutation("timer_start", {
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
            const parts = [`Started ${service?.name ?? "the timer"}.`];
            if (result.stopped) {
                parts.push(`Paused ${result.stopped.service_name} on ${result.stopped.job_label}.`);
            }
            if (result.clocked_in) {
                parts.push("You're clocked in for the day; clock out when you leave.");
            }
            notify.done(parts.join(" "));
        },
    });
    const keepLater = {onError: notify.failed, onSuccess: ({sent}: {sent: boolean}) => (sent ? undefined : notify.saved())};
    const pause = useSavedMutation("timer_pause", keepLater);
    const stop = useSavedMutation("timer_stop", keepLater);
    const pending = [start, pause, stop].find((mutation) => mutation.isPending);
    const busy = pending?.variables?.params.service_id;
    const action = (verb: string, service: Service) => ({
        params: {repair_id: job.id, service_id: service.id},
        label: `${verb} ${service.name} on ${job.label}`,
        timer: {
            job_name: job.name,
            job_label: job.label,
            service_name: service.name,
            logged_hours: service.my_hours,
            estimated_hours: service.estimated_hours,
        },
    });
    const stopButton = (service: Service) => (
        <Button
            label="Stop"
            variant="destructive"
            size="lg"
            icon={<Icon icon="stop" />}
            isLoading={pending === stop && busy === service.id}
            isDisabled={busy !== undefined}
            onClick={() => stop.mutate(action("Stop", service))}
        />
    );

    if (job.services.length === 0) {
        return (
            <Card>
                <EmptyState
                    isCompact
                    title="No accepted services"
                    description="The office hasn't accepted any work on this job yet, so there is nothing to time."
                />
            </Card>
        );
    }
    return (
        <VStack>
            <List
                hasDividers
                edge="flush"
                density="spacious"
                header={<Heading level={2}>Services</Heading>}
            >
                {job.services.map((service) => (
                    <ListItem
                        key={service.id}
                        itemKey={service.id}
                        label={service.name}
                        description={<ServiceHours service={service} />}
                        endContent={
                            service.timer.running && service.timer.started_at ? (
                                <HStack gap={3} vAlign="center">
                                    <Timer startTime={epochMs(service.timer.started_at)} format="clock" type="large" color="primary" />
                                    <Button
                                        label="Pause"
                                        variant="secondary"
                                        size="lg"
                                        icon={<Icon icon={PauseIcon} />}
                                        isLoading={pending === pause && busy === service.id}
                                        isDisabled={busy !== undefined}
                                        onClick={() => pause.mutate(action("Pause", service))}
                                    />
                                    {stopButton(service)}
                                </HStack>
                            ) : (
                                <HStack gap={3} vAlign="center">
                                    {service.timer.paused ? <Badge label="Paused" variant="neutral" /> : null}
                                    <Button
                                        label={service.timer.paused ? "Resume" : "Start"}
                                        variant="primary"
                                        size="lg"
                                        icon={<Icon icon={PlayIcon} />}
                                        isLoading={pending === start && busy === service.id}
                                        isDisabled={busy !== undefined}
                                        onClick={() => start.mutate(action("Start", service))}
                                    />
                                    {service.timer.paused ? stopButton(service) : null}
                                </HStack>
                            )
                        }
                    />
                ))}
            </List>
        </VStack>
    );
}

function ServiceHours({service}: {service: Service}) {
    const parts = [`Mine ${formatHours(service.my_hours)}`, `All ${formatHours(service.actual_hours)}`];
    if (service.estimated_hours) {
        parts.push(`Estimate ${formatHours(service.estimated_hours)}`);
    }
    const over = service.estimated_hours > 0 && service.actual_hours > service.estimated_hours;
    return (
        <Text type="supporting" color={over ? "accent" : "secondary"} hasTabularNumbers>
            {parts.join(" · ")}
        </Text>
    );
}

/** The office's own Repair Notes, and the way to the job's conversation. */
function Messages({job}: {job: JobDetail}) {
    const href = useHref();
    return (
        <Card>
            <VStack gap={3}>
                <Heading level={2}>Messages</Heading>
                <Text type="supporting">
                    {job.unread_messages
                        ? `${job.unread_messages} unread from the office.`
                        : "Parts to order, a question, how it's going: message the office."}
                </Text>
                <HStack hAlign="end">
                    <Button
                        label={job.unread_messages ? "Read messages" : "Message the office"}
                        variant={job.unread_messages ? "primary" : "secondary"}
                        href={href({to: "/jobs/$jobId/messages", params: {jobId: job.id}})}
                    />
                </HStack>
                {job.internal_notes ? (
                    <VStack gap={1}>
                        <Heading level={3}>Repair notes</Heading>
                        <Text textWrap="pretty" display="block" xstyle={styles.lines}>
                            {job.internal_notes}
                        </Text>
                    </VStack>
                ) : null}
            </VStack>
        </Card>
    );
}

function VehicleCard({job}: {job: JobDetail}) {
    const vehicle = job.vehicle;
    return (
        <Card>
            <VStack gap={3}>
                <Heading level={2}>Vehicle</Heading>
                {vehicle ? (
                    <MetadataList>
                        {vehicle.license_plate ? <MetadataListItem label="Plate">{vehicle.license_plate}</MetadataListItem> : null}
                        {vehicle.vin ? <MetadataListItem label="VIN">{vehicle.vin}</MetadataListItem> : null}
                        {vehicle.model_year ? <MetadataListItem label="Year">{vehicle.model_year}</MetadataListItem> : null}
                        {vehicle.unit_number ? <MetadataListItem label="Unit">{vehicle.unit_number}</MetadataListItem> : null}
                        {job.odometer_in ? (
                            <MetadataListItem label="Odometer in">{`${job.odometer_in.toLocaleString()} ${job.odometer_unit}`}</MetadataListItem>
                        ) : null}
                        {job.under_warranty ? <MetadataListItem label="Warranty">Under warranty</MetadataListItem> : null}
                        {job.sale_order ? <MetadataListItem label="Quote">{job.sale_order.name}</MetadataListItem> : null}
                    </MetadataList>
                ) : (
                    <Text type="supporting">No vehicle on this job.</Text>
                )}
            </VStack>
        </Card>
    );
}
