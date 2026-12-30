import writeExcelFile from 'write-excel-file/node';
import path from 'node:path';

import { headers, caseRow } from '../public/case-table.js';
export { headers, caseRow };

export async function writeWorkbook(runDir, results) {
  const rows = [headers, ...results.map(caseRow)].map((row,i) => row.map(value => ({
    type: String, value, wrap: true, alignVertical: 'top', borderStyle: 'thin',
    ...(i === 0 ? { fontWeight: 'bold', backgroundColor: '#C9DAF8' } : {}),
  })));
  const columns = [15,32,32,32,52,26,42,48].map(width => ({ width }));
  await writeExcelFile(rows, { columns, stickyRows: 1 }).toFile(path.join(runDir, 'test-cases.xlsx'));
}
