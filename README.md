# Flora Atlas — World Climate Zones & Plant Hardiness Explorer

An interactive React + TypeScript + Vite botanical climate atlas visualizing both **Köppen-Geiger climate zones (31 classes)** and **USDA Plant Hardiness Zones (1a–13b)** across the globe, architected cleanly as Step 1 for plant survival checking and garden plant discovery.

## Step 1 Features

- **Toggleable Global Climate Layers**: Switch seamlessly between **Köppen-Geiger (31 zones)** and **USDA Plant Hardiness Zones (1a–13b)** rendered in a distortion-minimized Natural Earth 1 projection with crisp 1:50m vector coastlines and country borders.
- **Real Global Gridded Climate Data**:
  - Köppen-Geiger classifications derived from the high-resolution Rubel et al. (2016) global grid (`0.25°`).
  - Global USDA Plant Hardiness half-zones (`1a–13b`) and climate vitals (estimated extreme minimum, mean annual, peak summer temperature, and solar irradiance) derived from NASA GLDAS `0.25°` land observations.
- **Interactive Zone Isolation & Climate Twins**: Hover or click any Köppen climate family, individual zone, or USDA temperature band in the legend to highlight matching regions worldwide.
- **Location Pinning & Search**: Click anywhere on land or search 70+ global cities/botanical hubs (or type `lat, lon` coordinates) to inspect both classification systems side by side with °C/°F switching.

## Architecture & Step 2 Readiness

- `src/services/climateGridService.ts`: Loads compact lossless raster grids (`public/data/climate-grid-0p25.png`, `public/data/climate-stats-0p5.png`) and provides O(1) `getClimateAt(lat, lon)` lookups returning a complete `ClimatePointData` object.
- `src/types/plant.ts`: Forward-looking domain contracts (`PlantProfile`, `HardinessRange`, `PlantSurvivalAssessment`, `PlantCompatibilityEngine`) ready to evaluate whether any specific plant can survive at a pinned location or discover matching garden plants for a zone.

## Development

```bash
npm install
npm run dev
```

To typecheck, lint, and build for production:

```bash
npm run build
npm run lint
```
