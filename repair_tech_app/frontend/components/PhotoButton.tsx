/**
 * Copyright 2026 Avunu LLC (avu.nu)
 * License AGPL-3.0 or later (https://www.gnu.org/licenses/agpl.html).
 *
 * Add photos: from the device's own camera (capture="environment" opens the
 * rear camera straight away on a tablet), or from its photo library, several
 * at a time. Either way downscaled on the device before upload.
 */
import {Button} from "@astryxdesign/core/Button";
import {HStack} from "@astryxdesign/core/HStack";
import {Icon} from "@astryxdesign/core/Icon";
import {VisuallyHidden} from "@astryxdesign/core/VisuallyHidden";
import {CameraIcon, PhotoIcon} from "@heroicons/react/24/outline";
import {type ChangeEvent, useRef, useState} from "react";
import {downscalePhoto} from "../lib/image";
import {useNotify} from "./feedback";

type Source = "camera" | "library";

export function PhotoButton({onPhoto, isDisabled = false}: {onPhoto: (base64: string, name: string) => Promise<unknown>; isDisabled?: boolean}) {
    const notify = useNotify();
    const camera = useRef<HTMLInputElement>(null);
    const library = useRef<HTMLInputElement>(null);
    const [busy, setBusy] = useState<Source | null>(null);
    const add = async (source: Source, files: File[]): Promise<void> => {
        setBusy(source);
        try {
            // One at a time: a dozen full-size photos decoded at once can
            // exhaust a tablet's memory, and they keep the order picked.
            for (const file of files) {
                // oxlint-disable-next-line no-await-in-loop
                await onPhoto(await downscalePhoto(file), file.name.replace(/\.\w+$/, ".jpg"));
            }
        } catch (error) {
            notify.failed(error);
        } finally {
            setBusy(null);
        }
    };
    const onChange = (source: Source) => (event: ChangeEvent<HTMLInputElement>) => {
        const files = Array.from(event.currentTarget.files ?? []);
        // Cleared at once, so picking the same photo again counts as a change.
        event.currentTarget.value = "";
        if (files.length) {
            void add(source, files);
        }
    };
    return (
        <>
            <HStack gap={2} wrap="wrap">
                <Button
                    label="Take photo"
                    icon={<Icon icon={CameraIcon} />}
                    isLoading={busy === "camera"}
                    isDisabled={isDisabled || busy !== null}
                    onClick={() => camera.current?.click()}
                />
                <Button
                    label="Choose photos"
                    icon={<Icon icon={PhotoIcon} />}
                    isLoading={busy === "library"}
                    isDisabled={isDisabled || busy !== null}
                    onClick={() => library.current?.click()}
                />
            </HStack>
            <VisuallyHidden>
                <input ref={camera} type="file" accept="image/*" capture="environment" tabIndex={-1} aria-hidden="true" onChange={onChange("camera")} />
                <input ref={library} type="file" accept="image/*" multiple tabIndex={-1} aria-hidden="true" onChange={onChange("library")} />
            </VisuallyHidden>
        </>
    );
}
