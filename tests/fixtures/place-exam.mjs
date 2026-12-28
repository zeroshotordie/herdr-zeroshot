// The open half of the place exam (place-exam.json beside this file), ready to use: in the file
// "~" stands for a home folder, and a made-up one is put in here when the exam loads. Written out
// whole it is the kind of text the clean-room scan exists to catch. This file exports no list, so
// the drafts are not also read as texts for the any-text rules.

import fs from "node:fs";

const madeUpHome = ["", "Users", "sam-example"].join("/");
const inHome = (path) => (path.startsWith("~") ? `${madeUpHome}${path.slice(1)}` : path);

/**
 * @returns {{ home: string, setups: Record<string, { current: string, context: object, places: object[] }>,
 *   entries: { id: string, setup: string, draft: string, expect: string, place: string | null, note: string }[] }}
 */
export function loadPlaceExam() {
  const exam = JSON.parse(fs.readFileSync(new URL("./place-exam.json", import.meta.url), "utf8"));
  const setups = {};
  for (const [name, setup] of Object.entries(exam.setups)) {
    const current = inHome(setup.current);
    setups[name] = {
      current,
      // What the dialog knows when it asks the matcher.
      context: {
        current,
        pairedMachine: setup.currentOnPairedMachine === true,
        handPicked: setup.handPicked === true,
      },
      places: setup.places.map((place) => ({ ...place, path: inHome(place.path) })),
    };
  }
  return { home: madeUpHome, setups, entries: exam.entries };
}
