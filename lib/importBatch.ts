/**
 * Rows one batch request may carry.
 *
 * Deliberately small: the slowest tab measured (Bank ACC., 11 rows/s) needs ~36s for
 * 400 rows and the workbook is re-read on every request, so a bigger window only moves
 * the platform ceiling closer. One number, used by the screen and by the route.
 */
export const IMPORT_BATCH_ROWS = Number(process.env.IMPORT_BATCH_ROWS ?? 400);
