// Demo build: no AI. The app opens straight into the preloaded content plans
// from demo-data.js.
export const AI_ENABLED = false;
export const LOCK = {};
export async function ai() {
  throw new Error("AI writing is switched off in this demo.");
}
