"use client";

import { Bloom, EffectComposer, Noise, ToneMapping, Vignette } from "@react-three/postprocessing";
import { BlendFunction, ToneMappingMode } from "postprocessing";
import { useState } from "react";
import { isLowPowerDevice } from "@/lib/r3f-utils";

/**
 * The scene's post-processing stack, in the order a camera would apply it.
 *
 * The composer renders into a half-float buffer, so mirror glints keep their
 * true over-1.0 brightness until the very end. That is what lets bloom pick
 * out only the hottest highlights — the glints and the brightest wall spots —
 * instead of hazing the whole frame.
 *
 * The composer turns off the renderer's own tone mapping, so `ToneMapping`
 * here replaces it. It runs after bloom: bloom needs the raw HDR values, and
 * tone mapping then rolls the bloomed highlights off smoothly instead of
 * clipping them to flat white.
 */
export function SceneEffects() {
  const [lowPower] = useState(isLowPowerDevice);

  return (
    <EffectComposer multisampling={lowPower ? 0 : 4}>
      <Bloom
        mipmapBlur
        // Only highlights well above white bloom; the grout and the dim
        // body of the ball stay crisp.
        luminanceThreshold={0.9}
        luminanceSmoothing={0.25}
        intensity={1.1}
        radius={0.75}
      />
      {/* ACES matches the renderer's default this replaces, and keeps the
          tiles' contrast — AgX was tried and flattened the ball to grey. */}
      <ToneMapping mode={ToneMappingMode.ACES_FILMIC} />
      <Vignette offset={0.3} darkness={0.65} />
      {/* A light film grain: breaks up banding in the dark background and
          makes the frame feel photographed rather than rendered. */}
      <Noise premultiply blendFunction={BlendFunction.SCREEN} opacity={0.35} />
    </EffectComposer>
  );
}
