import {
  BASE_MAP_H,
  BASE_MAP_W,
  buildProjectionLookup,
  buildViewportProjectionLookup,
  createBaseProjection,
  renderClimateRasterPixels,
  type ProjectionGridLookup,
  type RasterPaintMode,
  type ViewportLookupParams,
} from '../utils/mapRenderer';

export type MapRasterWorkerRequest =
  | {
      type: 'init';
      koppenVisual: Uint8Array;
      usdaVisual: Uint8Array;
    }
  | {
      type: 'render-base';
      requestId: number;
      mode: RasterPaintMode;
      activeZoneIds: number[] | null;
      gridId?: string;
      grid?: Uint8Array;
    }
  | {
      type: 'render-detail';
      requestId: number;
      viewKey: string;
      lookupParams: ViewportLookupParams;
      mode: RasterPaintMode;
      activeZoneIds: number[] | null;
      pixelsPerCell: number;
      gridId?: string;
      grid?: Uint8Array;
    };

export type MapRasterWorkerResponse =
  | {
      type: 'raster-result';
      kind: 'base';
      requestId: number;
      width: number;
      height: number;
      pixels: ArrayBuffer;
    }
  | {
      type: 'raster-result';
      kind: 'detail';
      requestId: number;
      viewKey: string;
      detailScale: number;
      width: number;
      height: number;
      pixels: ArrayBuffer;
    };

interface MinimalWorkerScope {
  onmessage: ((event: MessageEvent<MapRasterWorkerRequest>) => void) | null;
  postMessage: (message: MapRasterWorkerResponse, transfer?: Transferable[]) => void;
}

const workerSelf = globalThis as unknown as MinimalWorkerScope;

const MAX_CUSTOM_GRIDS = 8;

let koppenVisual: Uint8Array | null = null;
let usdaVisual: Uint8Array | null = null;
const customGrids = new Map<string, Uint8Array>();

const baseProjection = createBaseProjection();
let baseLookup: ProjectionGridLookup | null = null;
let lastDetailViewKey: string | null = null;
let lastDetailLookup: ProjectionGridLookup | null = null;

function ensureBaseLookup(): ProjectionGridLookup {
  if (!baseLookup) {
    baseLookup = buildProjectionLookup(baseProjection);
  }
  return baseLookup;
}

function storeCustomGrid(gridId: string, grid: Uint8Array): void {
  if (customGrids.has(gridId)) {
    customGrids.delete(gridId);
  }
  customGrids.set(gridId, grid);
  if (customGrids.size > MAX_CUSTOM_GRIDS) {
    const oldest = customGrids.keys().next().value;
    if (oldest !== undefined) customGrids.delete(oldest);
  }
}

function resolveGrid(
  mode: RasterPaintMode,
  gridId?: string,
  grid?: Uint8Array
): Uint8Array | null {
  if (mode === 'koppen') return koppenVisual;
  if (mode === 'usda') return usdaVisual;
  if (gridId && grid) {
    storeCustomGrid(gridId, grid);
    return grid;
  }
  if (gridId) {
    return customGrids.get(gridId) ?? null;
  }
  return grid ?? null;
}

workerSelf.onmessage = (event: MessageEvent<MapRasterWorkerRequest>) => {
  const msg = event.data;

  if (msg.type === 'init') {
    koppenVisual = msg.koppenVisual;
    usdaVisual = msg.usdaVisual;
    customGrids.clear();
    // Precompute the 1600x840 projection lookup off the main thread immediately
    ensureBaseLookup();
    return;
  }

  if (msg.type === 'render-base') {
    const grid = resolveGrid(msg.mode, msg.gridId, msg.grid);
    if (!grid) return;

    const lookup = ensureBaseLookup();
    const activeSet =
      msg.activeZoneIds && msg.activeZoneIds.length > 0 ? new Set(msg.activeZoneIds) : null;
    const pixels = renderClimateRasterPixels(lookup, grid, msg.mode, activeSet);
    const buffer = pixels.buffer as ArrayBuffer;

    workerSelf.postMessage(
      {
        type: 'raster-result',
        kind: 'base',
        requestId: msg.requestId,
        width: BASE_MAP_W,
        height: BASE_MAP_H,
        pixels: buffer,
      },
      [buffer]
    );
    return;
  }

  if (msg.type === 'render-detail') {
    const grid = resolveGrid(msg.mode, msg.gridId, msg.grid);
    if (!grid) return;

    let lookup: ProjectionGridLookup;
    if (lastDetailLookup && lastDetailViewKey === msg.viewKey) {
      lookup = lastDetailLookup;
    } else {
      lookup = buildViewportProjectionLookup(baseProjection, msg.lookupParams);
      lastDetailViewKey = msg.viewKey;
      lastDetailLookup = lookup;
    }

    const activeSet =
      msg.activeZoneIds && msg.activeZoneIds.length > 0 ? new Set(msg.activeZoneIds) : null;
    const pixels = renderClimateRasterPixels(
      lookup,
      grid,
      msg.mode,
      activeSet,
      msg.pixelsPerCell
    );
    const buffer = pixels.buffer as ArrayBuffer;

    workerSelf.postMessage(
      {
        type: 'raster-result',
        kind: 'detail',
        requestId: msg.requestId,
        viewKey: msg.viewKey,
        detailScale: msg.lookupParams.detailScale,
        width: lookup.width,
        height: lookup.height,
        pixels: buffer,
      },
      [buffer]
    );
  }
};
