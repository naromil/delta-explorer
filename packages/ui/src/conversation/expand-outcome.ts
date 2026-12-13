/** Whether an expansion could start; `reason` names why not, for a notice or a test. */
/** A canvas names the card it put the expansion in (`cardId`), which then becomes the one read. */
export type ExpandOutcome = { ok: true; cardId?: string } | { ok: false; reason: string }
