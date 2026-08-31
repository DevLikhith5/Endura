export const START_RUN_EVENT = 'endura:start-run';

/** Ask the Runs page to focus the new-run input (used by the sidebar CTA). */
export function requestStartRun(): void {
  window.dispatchEvent(new Event(START_RUN_EVENT));
}
