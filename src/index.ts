// ── External Dependencies & Registrations
// import { useDataTable } from '@dpuse/dpuse-shared';
import { loadTool } from '@dpuse/dpuse-shared';
import type {
    CartesianChartVisualiserInterface,
    ComponentReferenceConfig,
    HighlightingMarkdownParserInterface,
    LocalisedReference,
    PeriodFlowBoundariesChartVisualiserInterface,
    PolarChartVisualiserInterface,
    PresentationCartesianTypeId,
    PresentationCategoryId,
    PresentationConfig,
    PresentationPolarTypeId,
    PresentationRangeTypeId,
    PresentationVisualCartesianChartViewConfig,
    PresentationVisualConfig,
    PresentationVisualPeriodFlowBoundariesChartViewConfig,
    PresentationVisualPolarChartViewConfig,
    PresentationVisualRangeChartViewConfig,
    // PresentationVisualValueTableViewConfig,
    PresentationVisualViewConfig,
    PresenterConfig,
    PresenterInterface,
    RangeChartVisualiserInterface,
    ThemedVisualiserInterface,
    ToolConfig,
    VendorOptionsVisualiserInterface
} from '@dpuse/dpuse-shared';

// ── Data
import config from '~/config.json';
import configPresentations from '~/configPresentations.json';
import { useSampleData } from '@/composers/useSampleData';

// ── Types ────────────────────────────────────────────────────────────────────────────────────────────────────────────

// What the presenter asks of the Highcharts tool: each kind of chart it draws, charts given as Highcharts' own options,
// and the colour mode.
type HighchartsTool = CartesianChartVisualiserInterface &
    PeriodFlowBoundariesChartVisualiserInterface &
    PolarChartVisualiserInterface &
    RangeChartVisualiserInterface &
    ThemedVisualiserInterface &
    VendorOptionsVisualiserInterface;

// ── Presenters ───────────────────────────────────────────────────────────────────────────────────────────────────────

export class Presenter implements PresenterInterface {
    readonly config: PresenterConfig; // TODO: If we remove list method, then config is not needed. Would make presenter slightly smaller.
    colorModeId: string;
    // readonly valueTable;
    readonly sampleData;
    readonly sanitizeHTML; // The app's sanitiser, so the presenter does not bundle a second DOMPurify.
    readonly toolConfigs;

    highchartsTool?: HighchartsTool;
    micromarkTool?: HighlightingMarkdownParserInterface;

    constructor(toolConfigs: ToolConfig[], colorModeId: string, sanitizeHTML: (html: string) => string) {
        this.config = config as PresenterConfig;
        this.toolConfigs = toolConfigs;
        this.colorModeId = colorModeId;
        this.sanitizeHTML = sanitizeHTML;

        // this.valueTable = useDataTable(); // TODO?
        this.sampleData = useSampleData(); // TODO?
    }

    // ── Actions ──────────────────────────────────────────────────────────────────────────────────────────────────────

    // Operations - List. TODO: Is this needed? Is 'configPresentations.json' needed????
    list(): ComponentReferenceConfig[] {
        return this.config.presentations;
    }

    async render(presentationReference: LocalisedReference<ComponentReferenceConfig>, renderTo: HTMLElement, data?: unknown): Promise<void> {
        // Use presentation path to retrieve presentation.
        const presentationPath = presentationReference.path as keyof typeof configPresentations;
        const presentationLabel = presentationReference.label;
        const presentationDescription = presentationReference.description;

        const presentation = configPresentations[presentationPath] as PresentationConfig;

        // Substitute values for label and description placeholders in content.
        let processedMarkdown = presentation.content;
        processedMarkdown = processedMarkdown.replaceAll('{{label}}', () => presentationLabel);
        // processedMarkdown = processedMarkdown.replaceAll('{{description}}', () => presentationDescription); // TODO

        // Render markdown to HTML
        this.micromarkTool ??= await loadTool<HighlightingMarkdownParserInterface>(this.toolConfigs, 'micromark-markdown-parser');
        const html = this.micromarkTool.render(processedMarkdown, { directives: true, tables: true }); // TODO: Need to pass tables from frontend.
        renderTo.innerHTML = this.sanitizeHTML(html);
        // colorModeId is passed explicitly (rather than relying on the tool's own state) because micromarkTool is
        // lazily created above: any setColorMode() call received before this instance existed never reached it, so
        // its internal state could still be the 'light' default even if this.colorModeId is 'dark'.
        await this.micromarkTool.highlight(renderTo, this.colorModeId);

        // ????
        this.highchartsTool ??= await loadTool<HighchartsTool>(this.toolConfigs, 'highcharts-visualiser');
        // colorModeId is passed explicitly for the same reason as micromarkTool.highlight() above: highchartsTool
        // is lazily created here, so any setColorMode() call received before this instance existed never reached it.
        this.highchartsTool.setColorMode(this.colorModeId);

        for (const visualElements of renderTo.querySelectorAll('.dpuse-highcharts')) {
            try {
                const datasetOptions = decodeURIComponent((visualElements as HTMLElement).dataset['options'] ?? '');
                const options = JSON.parse(datasetOptions) as Record<string, unknown>;
                const viewContainerElement = document.createElement('div');
                visualElements.append(viewContainerElement);
                await this.highchartsTool.render(options, viewContainerElement);
            } catch (error) {
                console.log(999, error);
            }
        }

        for (const visualElements of renderTo.querySelectorAll('.dpuse-visual')) {
            const datasetOptions = decodeURIComponent((visualElements as HTMLElement).dataset['options'] ?? '');
            try {
                const visualConfig = JSON.parse(datasetOptions) as PresentationVisualConfig;

                if (!data) {
                    for (const measure of visualConfig.content.data.measures) {
                        measure.values = this.sampleData.getMeasureValues([measure.id]);
                    }
                }

                const tabBarElement = document.createElement('div');
                tabBarElement.className = 'dp-tab-bar';
                const viewContainerElement = document.createElement('div');
                let defaultCategoryId: PresentationCategoryId | undefined;
                let defaultTypeId: string | undefined;
                for (const viewConfig of visualConfig.views) {
                    const viewTab = this.createVisualViewTab(viewConfig, visualConfig, viewContainerElement);
                    if (!viewTab) continue;

                    if (!defaultTypeId || viewTab.isDefault) {
                        defaultCategoryId = viewTab.categoryId;
                        defaultTypeId = viewTab.typeId;
                    }
                    tabBarElement.append(viewTab.element);
                }
                visualElements.append(tabBarElement);
                visualElements.append(viewContainerElement);
                await this.renderDefaultVisualView(defaultCategoryId, defaultTypeId, visualConfig, viewContainerElement);
            } catch (error) {
                console.error(error);
                visualElements.textContent = 'Invalid options.';
            }
        }
    }

    setColorMode(id: string) {
        this.colorModeId = id;
        // Guarded because micromarkTool/highchartsTool may not be loaded yet (they're created lazily in render());
        // if not loaded, there's nothing rendered yet to update, and the next render() will pick up this.colorModeId anyway.
        if (this.micromarkTool) this.micromarkTool.setColorMode(this.colorModeId);
        if (this.highchartsTool) this.highchartsTool.setColorMode(this.colorModeId);
    }

    // ── Helpers ──────────────────────────────────────────────────────────────────────────────────────────────────────

    private createVisualViewTab(
        viewConfig: PresentationVisualViewConfig,
        visualConfig: PresentationVisualConfig,
        viewContainerElement: HTMLElement
    ): { element: HTMLElement; categoryId: PresentationCategoryId; typeId?: string; isDefault: boolean | undefined } | undefined {
        const viewCategoryId = viewConfig.categoryId;
        const element = document.createElement('div');

        switch (viewCategoryId) {
            case 'cartesianChart': {
                const cartesianViewConfig = viewConfig as PresentationVisualCartesianChartViewConfig;
                element.textContent = cartesianViewConfig.typeId;
                element.addEventListener('click', () => {
                    void this.highchartsTool?.renderCartesianChart(visualConfig.content, viewContainerElement, { typeId: cartesianViewConfig.typeId });
                });
                return { element, categoryId: viewCategoryId, typeId: cartesianViewConfig.typeId, isDefault: cartesianViewConfig.default };
            }
            case 'periodFlowBoundariesChart': {
                const periodFlowBoundariesViewConfig = viewConfig as PresentationVisualPeriodFlowBoundariesChartViewConfig;
                element.textContent = viewCategoryId;
                element.addEventListener('click', () => {
                    void this.highchartsTool?.renderPeriodFlowBoundaries(visualConfig.content, viewContainerElement);
                });
                return { element, categoryId: viewCategoryId, isDefault: periodFlowBoundariesViewConfig.default };
            }
            case 'polarChart': {
                const polarViewConfig = viewConfig as PresentationVisualPolarChartViewConfig;
                element.textContent = polarViewConfig.typeId;
                element.addEventListener('click', () => {
                    void this.highchartsTool?.renderPolarChart(visualConfig.content, viewContainerElement, { typeId: polarViewConfig.typeId });
                });
                return { element, categoryId: viewCategoryId, typeId: polarViewConfig.typeId, isDefault: polarViewConfig.default };
            }
            case 'rangeChart': {
                const rangeViewConfig = viewConfig as PresentationVisualRangeChartViewConfig;
                element.textContent = rangeViewConfig.typeId;
                element.addEventListener('click', () => {
                    void this.highchartsTool?.renderRangeChart(visualConfig.content, viewContainerElement, { typeId: rangeViewConfig.typeId });
                });
                return { element, categoryId: viewCategoryId, typeId: rangeViewConfig.typeId, isDefault: rangeViewConfig.default };
            }
            // case 'valueTable': {
            //     const valueTableViewConfig = viewConfig as PresentationVisualValueTableViewConfig;
            //     element.textContent = viewCategoryId;
            //     element.addEventListener('click', () => this.valueTable.render(visualConfig.content, viewContainerElement));
            //     return { element, categoryId: viewCategoryId, isDefault: valueTableViewConfig.default };
            // }
            default:
                return undefined;
        }
    }

    private async renderDefaultVisualView(
        categoryId: PresentationCategoryId | undefined,
        typeId: string | undefined,
        visualConfig: PresentationVisualConfig,
        viewContainerElement: HTMLElement
    ): Promise<void> {
        if (!this.highchartsTool) return;

        switch (categoryId) {
            case 'cartesianChart':
                await this.highchartsTool.renderCartesianChart(visualConfig.content, viewContainerElement, { typeId: typeId as PresentationCartesianTypeId });
                break;
            case 'periodFlowBoundariesChart':
                await this.highchartsTool.renderPeriodFlowBoundaries(visualConfig.content, viewContainerElement);
                break;
            case 'polarChart':
                await this.highchartsTool.renderPolarChart(visualConfig.content, viewContainerElement, { typeId: typeId as PresentationPolarTypeId });
                break;
            case 'rangeChart':
                await this.highchartsTool.renderRangeChart(visualConfig.content, viewContainerElement, { typeId: typeId as PresentationRangeTypeId });
                break;
            // case 'valueTable':
            //     this.valueTable.render(visualConfig.content, viewContainerElement);
            //     break;
        }
    }
}
