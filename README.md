# Disco Ball

An interactive 3D mirror ball for the browser, built with React Three Fiber and
Three.js. It spins under a studio light, throws scattered glints onto the wall
behind it, and hangs from a thin nylon wire. Drag to swing the camera around it,
or hit the lightbulb in the corner to kill the lights.

It started as the hero of my portfolio and now lives here as a standalone
piece, git history included.

## What you can do

- **Drag** anywhere to orbit the camera. It is clamped to a small arc and
  springs back when you let go. (Off on mobile, so the page can still scroll.)
- **Toggle the lights** with the lightbulb button. The ball stops, the wall
  glow fades and the scene swaps to a dark HDRI.
- **Resize the window.** The ball and its glow scale continuously with the
  viewport.

## How it's made

- **Mirror tiles without the geometry.** The ball is a single smooth sphere.
  The tiles are painted onto it as procedural colour, normal and roughness
  maps using the Canvas API, so every tile catches light differently without
  thousands of meshes. Rings near the poles hold fewer tiles, so they stay
  roughly square all the way round.
- **Real reflections.** The ball is fully metallic, so almost everything you
  see is reflected light from an HDRI environment and a few point lights
  placed to show up as glints.
- **A wall full of light.** The spots on the wall are scattered with
  Poisson-disk and jittered-grid layouts and twinkle with short, sharp
  flashes.
- **Fast.** It runs at a steady 60 fps (7–9 ms frames) with only four draw
  calls and about 9 MB of GPU memory.
- **Accessible.** With `prefers-reduced-motion` set, everything holds still and
  the frame loop stops. The light toggle is a real button with
  `aria-pressed`.

## Built with

Vite, React 19, TypeScript, React Three Fiber, drei, Three.js and Tailwind CSS 4.

## Run it locally

```bash
npm install
npm run dev
```

The look is tuned in `src/data/discoBallPresets.json`.

## License

[MIT](LICENSE)
