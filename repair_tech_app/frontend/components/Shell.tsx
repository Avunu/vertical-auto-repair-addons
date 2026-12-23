/**
 * Copyright 2026 Avunu LLC (avu.nu)
 * License AGPL-3.0 or later (https://www.gnu.org/licenses/agpl.html).
 *
 * The frame around every screen: navigation, the time clock, the timer tray
 * along the bottom (the running timer and the paused ones, from anywhere),
 * and what the device should know - a banner when the server can't be reached,
 * when saved changes wait for it (SavedChanges.tsx) or when a new version is
 * ready, the technician's own jobs read ahead so they open without it, the screen kept awake while a timer runs, the app icon
 * badged with the unread messages - and what the service worker says: a
 * push refreshes what's on screen, a tap on one opens its screen.
 */
import {AppShell} from "@astryxdesign/core/AppShell";
import {Badge} from "@astryxdesign/core/Badge";
import {Banner} from "@astryxdesign/core/Banner";
import {Button} from "@astryxdesign/core/Button";
import {HStack} from "@astryxdesign/core/HStack";
import {Icon} from "@astryxdesign/core/Icon";
import {IconButton} from "@astryxdesign/core/IconButton";
import {Layout, LayoutContent} from "@astryxdesign/core/Layout";
import {TopNav, TopNavHeading, TopNavItem} from "@astryxdesign/core/TopNav";
import {QrCodeIcon} from "@heroicons/react/24/outline";
import {useQuery, useQueryClient, useSuspenseQuery} from "@tanstack/react-query";
import {Outlet, useLocation, useNavigate, useRouter} from "@tanstack/react-router";
import {useEffect} from "react";
import {MODEL, odoo} from "../data/odoo";
import {withPendingShift} from "../data/pending";
import {facade, outbox, readAhead, useReachable, useSavedActions, useSavedMutation} from "../data/queries";
import {useAppBadge, useOnline, useServiceWorkerMessages, useUpdateAvailable, useWakeLock} from "../lib/device";
import {formatHours} from "../lib/time";
import {useNotify} from "./feedback";
import {useHref} from "./links";
import {useOpenScanner, useScanHandler} from "./scan";
import {SavedChangesBanner} from "./SavedChanges";
import {TimerTray} from "./TimerTray";

/** How often the header asks about the shift: the timer itself ticks locally. */
const SHIFT_POLL_MS = 60_000;
/** How often it asks about unread messages, besides on every push. */
const INBOX_POLL_MS = 30_000;
/** How often it reads the technician's jobs ahead, for an outage. */
const READ_AHEAD_MS = 10 * 60_000;

export function Shell() {
    const {data: session} = useSuspenseQuery(facade("session", {}));
    const {data: lastShift} = useQuery({...facade("shift", {}), refetchInterval: SHIFT_POLL_MS});
    const saved = useSavedActions();
    const shift = lastShift && withPendingShift(lastShift, saved);
    const href = useHref();
    const {pathname} = useLocation();
    const online = useOnline();
    const reachable = useReachable();
    const update = useUpdateAvailable();
    const openScanner = useOpenScanner();
    const navigate = useNavigate();
    const notify = useNotify();
    const {data: inbox} = useQuery({...facade("inbox", {}), refetchInterval: INBOX_POLL_MS});
    const queryClient = useQueryClient();
    const router = useRouter();
    const running = shift?.running ?? null;
    const timers = shift?.timers ?? [];
    const unread = inbox?.unread ?? 0;
    useWakeLock(running !== null);
    useAppBadge(unread, running !== null);
    useServiceWorkerMessages({
        onPush: () => void queryClient.invalidateQueries({queryKey: [MODEL]}),
        onOpen: (path) => void router.navigate({href: `/${path}`}),
    });
    // Send what is saved: at once, and when the network or the screen is back.
    useEffect(() => {
        void outbox.setUser(session.uid);
        const flush = (): void => {
            if (document.visibilityState === "visible") {
                void outbox.flush();
            }
        };
        window.addEventListener("online", flush);
        document.addEventListener("visibilitychange", flush);
        return () => {
            window.removeEventListener("online", flush);
            document.removeEventListener("visibilitychange", flush);
        };
    }, [session.uid]);
    // Now, while the server answers: later it may not.
    useEffect(() => {
        if (!online || !reachable) {
            return undefined;
        }
        void outbox.flush();
        const abort = new AbortController();
        void readAhead(abort.signal);
        const timer = setInterval(() => void readAhead(abort.signal), READ_AHEAD_MS);
        return () => {
            abort.abort();
            clearInterval(timer);
        };
    }, [online, reachable]);
    // Up, with a session: what the browser tests wait for.
    useEffect(() => {
        document.documentElement.dataset["appReady"] = "";
    }, []);

    // Anywhere without a scanner of its own, a code opens its job.
    useScanHandler((code) => {
        void (async () => {
            try {
                const job = await odoo.call(MODEL, "find_job", {code});
                if (job) {
                    await navigate({to: "/jobs/$jobId", params: {jobId: job.id}});
                } else {
                    notify.failed(new Error(`No job matches ${code}.`));
                }
            } catch (error) {
                notify.failed(error);
            }
        })();
    }, {fallback: true});

    const down = !online || !reachable;
    const unsent = saved.some((action) => action.late || action.state === "refused");
    const banner = down || unsent ? (
        <SavedChangesBanner />
    ) : update.available ? (
        <Banner
            status="info"
            container="section"
            title="A new version is ready"
            endContent={<Button label="Update" variant="primary" size="sm" onClick={update.apply} />}
        />
    ) : null;

    return (
        <AppShell
            contentPadding={0}
            banner={banner}
            topNav={
                <TopNav
                    heading={<TopNavHeading heading="Technician" subheading={session.name} headingHref={href({to: "/jobs"})} />}
                    startContent={
                        <>
                            <TopNavItem label="My Jobs" href={href({to: "/jobs"})} isSelected={(pathname.startsWith("/jobs") && !pathname.endsWith("/messages")) || pathname.startsWith("/inspections")} />
                            <TopNavItem label="Messages" href={href({to: "/messages"})} isSelected={pathname.startsWith("/messages") || pathname.endsWith("/messages")}>
                                <HStack gap={1} vAlign="center">
                                    Messages
                                    {unread ? <Badge label={String(unread)} variant="red" /> : null}
                                </HStack>
                            </TopNavItem>
                            <TopNavItem label="Timesheets" href={href({to: "/timesheets"})} isSelected={pathname.startsWith("/timesheets")} />
                        </>
                    }
                    endContent={
                        <HStack gap={2} vAlign="center">
                            <ClockButton clockedIn={shift?.clocked_in ?? false} hoursToday={shift?.hours_today ?? 0} hasEmployee={session.employee !== null} />
                            <IconButton label="Scan" icon={<Icon icon={QrCodeIcon} />} onClick={() => openScanner()} />
                        </HStack>
                    }
                />
            }
        >
            <Layout
                content={
                    <LayoutContent padding={0}>
                        <Outlet />
                    </LayoutContent>
                }
                footer={timers.length > 0 ? <TimerTray timers={timers} /> : undefined}
            />
        </AppShell>
    );
}

function ClockButton({clockedIn, hoursToday, hasEmployee}: {clockedIn: boolean; hoursToday: number; hasEmployee: boolean}) {
    const notify = useNotify();
    const toggle = useSavedMutation("clock_toggle", {
        onError: notify.failed,
        onSuccess: (outcome) => {
            if (!outcome.sent) {
                notify.saved();
            } else if (outcome.result) {
                const {clocked_in, hours_today} = outcome.result;
                notify.done(clocked_in ? "Clocked in." : `Clocked out. ${formatHours(hours_today)} today.`);
            }
        },
    });
    return (
        <Button
            label={clockedIn ? "Clock out" : "Clock in"}
            variant={clockedIn ? "secondary" : "primary"}
            icon={<Icon icon="clock" />}
            tooltip={`${formatHours(hoursToday)} clocked today`}
            isDisabled={!hasEmployee}
            isLoading={toggle.isPending}
            onClick={() => toggle.mutate({params: {clock_in: !clockedIn}, label: clockedIn ? "Clock out" : "Clock in"})}
        />
    );
}
