/**
 * The launch switch: while it is on, every signed-in account opens the whole
 * product and nothing is sold.
 *
 * Plans, prices, billing and trials stay in the code untouched behind it, and no
 * stored subscription is rewritten, so the accounts' real plans are still there
 * when selling resumes.
 *
 * The database enforces portfolio writes on its own, so it has the same switch
 * in `resolve_effective_access_tier` (202612250005_open_access.sql). To go back
 * to paid plans: set this to `false` and deploy, then run
 * docs/operations/open-access-rollback.sql. In that order, the pages stop
 * offering a write before the database starts refusing it.
 */
export const OPEN_ACCESS: boolean = true;

/** What an open account is given. */
export const OPEN_ACCESS_TIER = 'elite' as const;
