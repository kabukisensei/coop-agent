// The window's Features view (FEATURES-DESIGN): this client's switches in
// ~/.coop/config as lib/features.mjs reads them, in the shape the renderer gets
// (coop:features, the window info's `features`). Read-only; desktop/main.mjs
// writes through lib/features.mjs setFeature. Here, not in main.mjs, so the
// tests run the window's own read path without Electron.
import { listFeatures } from "../../lib/features.mjs";

/** { ok, error, errorKind, file, features } for the config at `file`; never throws (a failure is ok: false, no features). */
export function featureViewFor(file) {
  try {
    const list = listFeatures({ file });
    return { ok: list.ok, error: list.error, errorKind: list.errorKind, file: list.file, features: list.features };
  } catch (error) {
    return { ok: false, error: error && error.message ? error.message : String(error), file: "", features: [] };
  }
}
