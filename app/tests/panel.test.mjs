// Panel stylesheet guards for the article surface.
import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

const css = await readFile(new URL("../public/styles.css", import.meta.url), "utf8");

test("the TikZ placeholder shimmers only while a figure is loading", () => {
  // An animated background-position is painted on the main thread, so a
  // placeholder that is still far below the viewport repaints the whole article
  // on every frame and makes clicks and typing in the panel stutter. The
  // animation belongs to the load flag that loadTikz sets once, on request.
  const animated = [...css.matchAll(/([^{}]+)\{([^}]*animation:\s*tikz-shimmer[^}]*)\}/g)];
  assert.equal(animated.length, 1, "exactly one rule animates the placeholder");
  assert.match(animated[0][1], /\[data-loading\]/, "the animation is gated on the load flag");
});
