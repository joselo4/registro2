import { csvDocument } from './operations.js';

function downloadBlob(blob, filename) {
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = filename;
  document.body.appendChild(anchor);
  anchor.click();
  anchor.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export async function inventoryPdf(title, headings, rows) {
  const { jsPDF } = await import('jspdf');
  const doc = new jsPDF({ orientation: 'landscape', unit: 'mm', format: 'a4' });
  doc.setProperties({ title, author: 'FRIOZO' });
  const margin = 12;
  const bottom = doc.internal.pageSize.getHeight() - margin;
  const usableWidth = doc.internal.pageSize.getWidth() - 2 * margin;
  const weights = headings.map(heading => ['Motivo', 'Operador (ID)', 'Artículo'].includes(heading) ? 1.8 : 1);
  const total = weights.reduce((sum, value) => sum + value, 0);
  const sizes = weights.map(weight => usableWidth * weight / total);

  function layout(values) {
    return values.map((value, index) => doc.splitTextToSize(String(value ?? ''), sizes[index] - 3));
  }

  function draw(lines, y, heading = false) {
    const height = 4 * Math.max(1, ...lines.map(parts => parts.length)) + 3;
    if (heading) {
      doc.setFillColor(239, 232, 238);
      doc.rect(margin, y, usableWidth, height, 'F');
    }
    let x = margin;
    lines.forEach((parts, index) => {
      doc.text(parts, x + 1.5, y + 4, { lineHeightFactor: 1.35 });
      x += sizes[index];
    });
    y += height;
    doc.setDrawColor(214, 204, 211);
    doc.line(margin, y, margin + usableWidth, y);
    return y;
  }

  function header() {
    doc.setFont('helvetica', 'bold').setFontSize(15);
    doc.text(`FRIOZO · ${title}`, margin, 16);
    doc.setFontSize(8);
    const next = draw(layout(headings), 22, true);
    doc.setFont('helvetica', 'normal');
    return next;
  }

  let y = header();
  for (const row of rows) {
    const lines = layout(row);
    if (y + 4 * Math.max(1, ...lines.map(parts => parts.length)) + 3 > bottom) {
      doc.addPage();
      y = header();
    }
    y = draw(lines, y);
  }
  return doc;
}

export async function saveInventoryExport({ format, filename, title, headings, rows }) {
  if (format === 'CSV') {
    downloadBlob(new Blob([csvDocument([headings, ...rows])], { type: 'text/csv;charset=utf-8' }), `${filename}.csv`);
  } else if (format === 'Excel') {
    const { default: writeExcelFile } = await import('write-excel-file/universal');
    const header = headings.map(value => ({ value, fontWeight: 'bold', backgroundColor: '#efe8ee' }));
    const columns = headings.map(heading => ({ width: ['Artículo', 'Motivo', 'Operador (ID)'].includes(heading) ? 34 : 18 }));
    const file = await writeExcelFile([header, ...rows], { columns, stickyRowsCount: 1 }).toBlob();
    downloadBlob(file, `${filename}.xlsx`);
  } else if (format === 'PDF') {
    const doc = await inventoryPdf(title, headings, rows);
    downloadBlob(doc.output('blob'), `${filename}.pdf`);
  }
}
