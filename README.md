# Disco Ball

An interactive 3D disco ball built with React Three Fiber and Three.js: a
procedurally tiled mirror ball with a glowing wall behind it, switchable
lights and drag-to-orbit. It was the hero of the first version of my
portfolio and was moved out of that repo with its git history.

## Tech Stack

- **Vite + React 19 + TypeScript 5**
- **React Three Fiber** and **drei** for canvas integration and HDRI environments
- **Three.js** for 3D graphics and procedural texture generation
- **Tailwind CSS 4** for the little UI there is

## Getting Started

```bash
npm install
npm run dev
```

```bash
npm run build
npm run preview
```

## Architecture

### Procedural tiles

The ball uses **procedural 2D textures** (Canvas API) rather than per-tile 3D geometry:

- **Why:** real 3D tiles visibly skew when tilted (silhouette distortion). The procedural approach gives per-tile sparkle variation without the geometry cost.
- **How:** `createFacetMaps()` paints three textures (colour, normal map, roughness map). The sphere mesh stays perfectly smooth; the tile look comes from the textures.
- **Deterministic:** a seeded `pseudoRandom` means the same parameters always produce the same look.

### Band scaling

Rings near the poles have fewer tiles than the equator: each band's tile count scales by `sin(θ)` to match the sphere's narrowing, so tiles stay roughly square everywhere.

### Presets

Visual parameters live in `src/data/discoBallPresets.json`, so the look can be tuned without touching component code.

### Drag

`useSceneOrbitDrag` orbits the camera; the older `useDragRotate` rotates a group directly. Both mutate Three.js objects instead of React state, because drag fires many events per second and re-renders would stall the frame loop.

## GPU memory

Canvas textures created with `new CanvasTexture()` hold GPU memory that the garbage collector can't reclaim. Always call `.dispose()` when done:

```typescript
useEffect(() => {
  return () => {
    facetMaps.map?.dispose();
    facetMaps.normalMap?.dispose();
    facetMaps.roughnessMap?.dispose();
  };
}, [facetMaps]);
```

## Performance

### Development-only metrics

In development, `usePerformanceMonitor` tracks real-time metrics. Read them in the DevTools console:

```javascript
window.performanceMetrics
// { fps, avgFrameTime, minFrameTime, maxFrameTime, drawCalls,
//   textureCount, geometryCount, heapSizeMB, timestamp }
```

They update every 500 ms and only run in development (`import.meta.env.DEV`).

### Baseline (measured on the portfolio)

| Metric | Value | Notes |
|--------|-------|-------|
| **Frame time** | 7–9 ms | Consistent 60 fps |
| **GPU memory** | ~9 MB | Textures + geometries |
| **JS heap** | 23–27 MB | Initial + runtime |
| **Draw calls** | 4 | Ball + wall + lights |
| **Textures** | 7 | Procedural + environment |

### Optimisations done

| Optimisation | Savings | Visual impact |
|---|---|---|
| Suspense boundary (lazy canvas) | 20–30% initial load | None |
| Reduced point lights (4→1) | 20–30% shader work | Subtle dimming |
| Texture resolution (1024→512) | 4× GPU memory | Imperceptible |
| Deferred HDRI loading | 20–30 ms first paint | None (async) |
| Wall glow circles (−30%) | 30% shader work | None (still dense) |

### Ideas

- Texture generation is CPU-bound on first render; memoise or pre-bake it if that becomes a problem.
- Texture streaming and WebP textures for mobile.
- Level of detail for distant views.

## Accessibility

- `prefers-reduced-motion` stops the ball, the wall glow and the frame loop (`useReducedMotion`).
- The canvas is `aria-hidden`; the lights toggle is a real button with an accessible name and `aria-pressed`.

## Resources

- [React Three Fiber docs](https://docs.pmnd.rs/react-three-fiber/)
- [Three.js docs](https://threejs.org/docs/)
- [drei docs](https://drei.docs.pmnd.rs/)

## License

MIT
