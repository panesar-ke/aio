import { download, generateCsv, mkConfig } from 'export-to-csv';

/**
 * `escapeFormulas` prefixes string cells that start with = + - @ so a
 * spreadsheet cannot run them as formulas. Opt in for user-controlled text;
 * it is off by default to keep existing exports unchanged.
 */
export function useExportExcel(
  fileName?: string,
  options?: { escapeFormulas?: boolean },
) {
  const csvConfig = mkConfig({
    fieldSeparator: ',',
    decimalSeparator: '.',
    useKeysAsHeaders: true,
    filename: fileName || 'data.csv',
    escapeFormulas: options?.escapeFormulas ?? false,
  });

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  function handleExport(data: Array<any>) {
    // export-to-csv derives headers from the first row and throws on none.
    if (data.length === 0) return;
    const csv = generateCsv(csvConfig)(data);
    download(csvConfig)(csv);
  }

  return handleExport;
}
