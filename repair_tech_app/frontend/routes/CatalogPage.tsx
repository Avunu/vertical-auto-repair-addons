/**
 * Copyright 2026 Avunu LLC (avu.nu)
 * License AGPL-3.0 or later (https://www.gnu.org/licenses/agpl.html).
 *
 * The parts catalog, for a job: search by name, part number or barcode,
 * narrow by category, and add what was installed - or, when it isn't there,
 * a new part (a scanned code that found nothing becomes its barcode, as
 * does a retail barcode a hardware scanner typed into the search). The search lives in the URL, so Back returns to the same
 * results.
 */
import {EmptyState} from "@astryxdesign/core/EmptyState";
import {HStack} from "@astryxdesign/core/HStack";
import {List, ListItem} from "@astryxdesign/core/List";
import {Pagination} from "@astryxdesign/core/Pagination";
import {Selector} from "@astryxdesign/core/Selector";
import {Spinner} from "@astryxdesign/core/Spinner";
import {Text} from "@astryxdesign/core/Text";
import {TextInput} from "@astryxdesign/core/TextInput";
import {VStack} from "@astryxdesign/core/VStack";
import {Badge} from "@astryxdesign/core/Badge";
import {Button} from "@astryxdesign/core/Button";
import {Icon} from "@astryxdesign/core/Icon";
import {PlusIcon} from "@heroicons/react/24/outline";
import {keepPreviousData, useQuery, useSuspenseQuery} from "@tanstack/react-query";
import {getRouteApi} from "@tanstack/react-router";
import {useDeferredValue, useEffect, useState} from "react";
import type {CatalogProduct, PartList} from "../api/api";
import {useHref} from "../components/links";
import {Page} from "../components/Page";
import {AddPartDialog, isRetailBarcode, NewPartDialog} from "../components/PartDialogs";
import {useScanHandler} from "../components/scan";
import {facade, useCacheWriter} from "../data/queries";
import {compact} from "../lib/compact";

const route = getRouteApi("/jobs/$jobId/catalog");
const ALL = "all";

export function CatalogPage() {
    const {jobId} = route.useParams();
    const search = route.useSearch();
    const navigate = route.useNavigate();
    const href = useHref();
    const writeCache = useCacheWriter();
    const {data: categories} = useSuspenseQuery(facade("catalog_categories", {}));
    const [text, setText] = useState(search.q ?? "");
    const typed = useDeferredValue(text);
    const [adding, setAdding] = useState<CatalogProduct | null>(null);
    const [creating, setCreating] = useState(false);
    // The last scanned code: searched for and not found, it is the new part's barcode.
    const [scanned, setScanned] = useState<string | null>(null);
    const onAdded = (list: PartList): void => {
        writeCache("parts", {repair_id: jobId}, list);
        void navigate({to: "/jobs/$jobId/parts", params: {jobId}, search: {}});
    };
    const newPart = <Button label="Add a new part" variant="primary" icon={<Icon icon={PlusIcon} />} onClick={() => setCreating(true)} />;

    // The URL follows the typing (replace: one Back leaves the catalog).
    useEffect(() => {
        const q = typed.trim();
        if (q !== (search.q ?? "")) {
            void navigate({search: (prev) => compact({...prev, page: undefined, q: q || undefined}), replace: true});
        }
    }, [typed, search.q, navigate]);
    // A scan searches for the code.
    useScanHandler((code) => {
        setScanned(code);
        setText(code);
    });
    const barcode = scanned !== null && scanned === search.q ? scanned : search.q && isRetailBarcode(search.q) ? search.q : undefined;

    const params = {
        ...(search.q ? {search: search.q} : {}),
        ...(search.category ? {category_id: search.category} : {}),
        page: search.page ?? 1,
    };
    const {data, isFetching} = useQuery({...facade("catalog", params), placeholderData: keepPreviousData});

    return (
        <Page
            title="Parts catalog"
            subtitle="Tap a part to add it to the job"
            backHref={href({to: "/jobs/$jobId/parts", params: {jobId}})}
            backLabel="Parts"
            actions={newPart}
            toolbar={
                <HStack gap={2} wrap="wrap" vAlign="end">
                    <TextInput
                        label="Search parts"
                        isLabelHidden
                        type="search"
                        startIcon="search"
                        placeholder="Name, part number or barcode"
                        value={text}
                        onChange={setText}
                        hasClear
                        hasAutoFocus
                        autoCapitalize="none"
                        hasAutoCorrect={false}
                        enterKeyHint="search"
                        isLoading={isFetching}
                        width="min(100%, 480px)"
                    />
                    <Selector
                        label="Category"
                        isLabelHidden
                        hasSearch
                        presentation="adaptive"
                        value={search.category ? String(search.category) : ALL}
                        options={[{value: ALL, label: "All categories"}, ...categories.map((c) => ({value: String(c.id), label: c.name}))]}
                        onChange={(value) =>
                            void navigate({search: (prev) => compact({...prev, page: undefined, category: value === ALL ? undefined : Number(value)}), replace: true})
                        }
                    />
                </HStack>
            }
        >
            <VStack gap={4} paddingBlock={4}>
                {!data ? (
                    <Spinner label="Searching" />
                ) : data.records.length === 0 ? (
                    <EmptyState
                        title="No parts found"
                        description={
                            barcode
                                ? `Nothing in the catalog has barcode ${barcode}. Add it as a new part, and the next scan finds it.`
                                : search.q
                                  ? `Nothing matches “${search.q}”. Not in the catalog? Add it as a new part.`
                                  : "This category is empty."
                        }
                        actions={newPart}
                    />
                ) : (
                    <>
                        <List hasDividers edge="flush" density="spacious">
                            {data.records.map((product) => (
                                <ListItem
                                    key={product.id}
                                    itemKey={product.id}
                                    label={product.name}
                                    description={[product.default_code, product.barcode].filter(Boolean).join(" · ") || undefined}
                                    endContent={
                                        <HStack gap={2} vAlign="center">
                                            <Badge label={`${product.qty_available} ${product.uom.name}`} variant={product.qty_available > 0 ? "green" : "neutral"} />
                                        </HStack>
                                    }
                                    onClick={() => setAdding(product)}
                                />
                            ))}
                        </List>
                        <HStack hAlign="between" vAlign="center" wrap="wrap" gap={2}>
                            <Text type="supporting">{`${data.total} parts`}</Text>
                            <Pagination
                                page={data.page}
                                pageSize={data.page_size}
                                totalItems={data.total}
                                variant="compact"
                                onChange={(page) => void navigate({search: (prev) => compact({...prev, page: page > 1 ? page : undefined})})}
                            />
                        </HStack>
                    </>
                )}
            </VStack>
            {adding ? (
                <AddPartDialog
                    repairId={jobId}
                    product={adding}
                    onClose={() => setAdding(null)}
                    onAdded={onAdded}
                />
            ) : null}
            {creating ? <NewPartDialog repairId={jobId} {...(barcode ? {barcode} : {search: search.q ?? ""})} onClose={() => setCreating(false)} onAdded={onAdded} /> : null}
        </Page>
    );
}
