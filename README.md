# Disco Ball

An interactive 3D mirror ball for the browser, built with React Three Fiber and
Three.js. It turns slowly on a chain under a warm pin spot in a low-lit
lounge, sparkles where its tiles catch the light, and every tile throws its
own spot of light around the room. Drag to walk the camera round it, or hit the lightbulb in the corner to
kill the lights.

It started as the hero of my portfolio and now lives here as a standalone
piece, git history included.

## What you can do

- **Drag** anywhere to orbit the camera all the way round the ball and tilt it
  up or down. A flick keeps it coasting for a moment.
- **Scroll or pinch** to zoom, from across the room to close enough to see
  single tiles.
- **Toggle the lights** with the lightbulb button. The pin spots die away
  through a warm halogen orange, the spots on the walls fade faintest first,
  and the motor winds the ball down.
- **Resize the window.** The ball scales continuously with the viewport.

## How it's made

- **Mirror tiles without the geometry.** The ball is a single smooth sphere.
  About 2,200 tiles are painted onto it as procedural colour, normal and
  roughness maps using the Canvas API, so every tile catches light
  differently without thousands of meshes. Rings near the poles hold fewer
  tiles, so they stay roughly square all the way round. A few tiles are
  chipped or tarnished, and the glass has a faint green-blue cast.
- **Spots cast from the real tiles.** Each frame, every tile is spun and
  swung to the ball's current pose, each pin spot is reflected off it, and
  the ray is followed to the wall it hits. Spots stretch as they cross a wall
  at an angle and curve in perspective onto the floor and ceiling, and a worn
  tile casts a dimmer spot. All of them, in every colour, are one draw call.
- **Sparkle where it really happens.** Fine four-point stars sit on the tiles
  flashing a pin spot straight at the camera, worked out from each tile's
  tilt exactly as the renderer applies it. They swell and fade as the ball
  turns, clustered round its highlight, like a real ball seen in person.
- **A room to reflect.** Instead of an HDRI photo, the ball mirrors a warm
  lounge built from glowing panels: brass sconces, cove light along the
  ceiling and a gold glow behind the bar. The same fittings throw soft pools
  of light on the room's faint walls, so the room matches what the ball shows.
- **Physical details.** The ball turns at about 1.4 RPM, sways slightly from
  its ceiling motor, and the spots on the walls wobble with it.
- **Accessible.** With `prefers-reduced-motion` set, the ball holds still and
  the frame loop stops. The light toggle is a real button with
  `aria-pressed`.

## Built with

Vite, React 19, TypeScript, React Three Fiber, drei, Three.js and Tailwind CSS 4.

## Run it locally

```bash
npm install
npm run dev
```

The ball's look is tuned in `src/data/discoBallPresets.json`, and the pin spots,
room and tile wear in `src/lib/discoBall.ts`.

## License

[MIT](LICENSE)
