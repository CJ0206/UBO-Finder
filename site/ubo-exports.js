/* UBO Finder exports. Both take the same plain "report" object; neither reads the page. */
(function (global) {
  'use strict';
  const RED = [192, 0, 0], INK = [28, 28, 30], GREY = [105, 105, 110], RULE = [214, 214, 218], PALE = [246, 246, 247];
  const CH = 'https://find-and-update.company-information.service.gov.uk/company/';
  const chLink = n => CH + encodeURIComponent(n) + '/persons-with-significant-control';
  const p2 = n => String(n).padStart(2, '0');
  const ukDate = iso => (iso ? iso.split('-').reverse().join('/') : '');
  const stamp = d => `${p2(d.getDate())}/${p2(d.getMonth() + 1)}/${d.getFullYear()} ${p2(d.getHours())}:${p2(d.getMinutes())}`;
  const utcDate = iso => (iso ? new Date(iso + 'T00:00:00Z') : null);
  const isOrdinaryStatus = s => !s || ['Active', 'Registered', 'Open', 'Not recorded'].includes(s);
  const statusText = o => (o.status === 'Ceased' ? `Ceased ${ukDate(o.ceasedOn)}`.trim() : 'Active');
  const DISCLAIMER = 'Percentages are the bands declared to Companies House at each step. They are not a calculated share of the company searched. '
    + 'Companies House does not hold ownership data for most overseas companies, so those routes usually end there.';

  function fileName(r, ext) {
    const safe = `${r.root.name} ${r.root.number}`.replace(/[^\p{L}\p{N} ._-]/gu, '').replace(/\s+/g, ' ').trim();
    const d = r.searchedAt;
    return `Ownership report - ${safe} - ${d.getFullYear()}-${p2(d.getMonth() + 1)}-${p2(d.getDate())}.${ext}`;
  }

  function buildPdf(r, assets, brand) {
    const doc = new global.jspdf.jsPDF({ unit: 'mm', format: 'a4' });
    [['Roboto-Regular.ttf', 'normal'], ['Roboto-Medium.ttf', 'bold']].forEach(([f, s]) => {
      doc.addFileToVFS(f, assets.fonts[f]); doc.addFont(f, 'Roboto', s);
    });
    const W = 210, H = 297, M = 16, CW = W - 2 * M, TOP = 27, BOTTOM = 20;
    const font = (style, size, col) => { doc.setFont('Roboto', style); doc.setFontSize(size); doc.setTextColor(...col); };
    const room = need => { if (y + need > H - BOTTOM) { doc.addPage(); y = TOP; } };
    const heading = (t, need) => { room(need); font('bold', 12.5, RED); doc.text(t, M, y + 4); y += 8; };
    const fit = (t, w) => { if (doc.getTextWidth(t) <= w) return t; let s = t; while (s.length > 1 && doc.getTextWidth(s + '...') > w) s = s.slice(0, -1); return s.trimEnd() + '...'; };
    let y = TOP + 3;

    font('normal', 9.5, GREY); doc.text('Company ownership report', M, y);
    y += 8; font('bold', 20, INK);
    doc.splitTextToSize(r.root.name, CW).forEach(l => { doc.text(l, M, y); y += 8; });
    y += 0.5;
    const facts = [['Company number', r.root.number], ['Company status', r.root.status], ['Registered in', r.root.country],
      ['Registered address', r.root.address], ['Searched', stamp(r.searchedAt)]];
    facts.forEach(([k, v]) => {
      font('normal', 9.5, INK); const lines = doc.splitTextToSize(v || 'Not available', CW - 38);
      font('normal', 9.5, GREY); doc.text(k, M, y); font('normal', 9.5, INK); doc.text(lines, M + 38, y); y += 5.2 * lines.length;
    });
    y += 5;
    if (r.incomplete) { font('bold', 9.5, RED); const l = doc.splitTextToSize(`Incomplete report. ${r.incomplete}`, CW); doc.text(l, M, y); y += l.length * 4.6 + 5; }

    const base = {
      theme: 'plain', margin: { left: M, right: M, top: TOP, bottom: BOTTOM }, rowPageBreak: 'avoid', showHead: 'everyPage',
      styles: { font: 'Roboto', fontSize: 9, textColor: INK, cellPadding: { top: 2, bottom: 2, left: 2, right: 2 }, overflow: 'linebreak', valign: 'top', lineColor: RULE, lineWidth: { bottom: 0.2 } },
      headStyles: { font: 'Roboto', fontStyle: 'bold', fontSize: 8.5, fillColor: PALE, textColor: INK }
    };

    heading('Where each ownership route ends', 40);
    doc.autoTable({ ...base, startY: y, head: [['Owner', 'Type', 'Route from the company searched']],
      body: r.endPoints.map(e => [e.name, e.type, e.route.join('  >  ')]),
      columnStyles: { 0: { cellWidth: 48, fontStyle: 'bold' }, 1: { cellWidth: 42 } } });
    y = doc.lastAutoTable.finalY + 5;
    font('normal', 8.5, GREY); const d = doc.splitTextToSize(DISCLAIMER, CW); room(d.length * 4); doc.text(d, M, y); y += d.length * 4 + 6;

    const rowH = 6.2;
    heading('Ownership structure', 8 + Math.min(r.tree.length, 8) * rowH);
    const lastY = {};
    r.tree.forEach(n => {
      if (y + rowH > H - BOTTOM) { doc.addPage(); y = TOP; Object.keys(lastY).forEach(k => { lastY[k] = TOP - 3; }); }
      const x = M + Math.min(n.depth, 12) * 7, ty = y + 3.5;
      if (n.depth) {
        doc.setDrawColor(165, 165, 170); doc.setLineWidth(0.25);
        const px = x - 5; doc.line(px, lastY[n.depth - 1], px, ty - 1.2); doc.line(px, ty - 1.2, x - 1, ty - 1.2);
      }
      lastY[n.depth] = ty + 1.2; font(n.depth ? 'normal' : 'bold', 9.5, INK); const nm = fit(n.name, W - M - x); doc.text(nm, x, ty);
      const nw = doc.getTextWidth(nm), left = W - M - x - nw - 3;
      if (n.detail && left > 15) { font('normal', 8.5, GREY); doc.text(fit(n.detail, left), x + nw + 3, ty); }
      y += rowH;
    });
    y += 7;

    heading('Owners of each company', 45);
    r.companies.forEach(c => {
      room(34);
      font('bold', 10.5, INK); const nl = doc.splitTextToSize(c.name, CW - 30); doc.text(nl, M, y + 3); if (!isOrdinaryStatus(c.status)) { font('normal', 8.5, GREY); doc.text(c.status, M, y + 3 + nl.length * 4.5); y += 4; }
      font('normal', 9, RED); doc.textWithLink(c.number, W - M - doc.getTextWidth(c.number), y + 3, { url: chLink(c.number) });
      y += 1.5 + nl.length * 4.5;
      if (c.owners.length) {
        doc.autoTable({ ...base, startY: y, head: [['Owner', 'Registered in', 'Shares', 'Votes', 'Other rights', 'Status']],
          body: c.owners.map(o => [
            { content: `${o.name}\n${o.type}`, owner: o },
            { content: [o.country || '-', o.number].filter(Boolean).join('\n'), linkTo: o.link ? o.number : '' },
            o.shares || '-', o.votes || '-', o.other || '-', statusText(o)]),
          columnStyles: { 0: { cellWidth: 50 }, 1: { cellWidth: 35 }, 2: { cellWidth: 20 }, 3: { cellWidth: 20 }, 5: { cellWidth: 22 } },
          didParseCell: h => { if (h.section === 'body' && c.owners[h.row.index].status === 'Ceased') h.cell.styles.textColor = [120, 120, 125]; },
          didDrawCell: h => { if (h.section === 'body' && h.cell.raw && h.cell.raw.linkTo) doc.link(h.cell.x, h.cell.y, h.cell.width, h.cell.height, { url: chLink(h.cell.raw.linkTo) }); } });
        y = doc.lastAutoTable.finalY + 1;
      }
      (c.notes || []).forEach(t => { font('normal', 8.5, GREY); const l = doc.splitTextToSize(t, CW - 4); room(l.length * 4 + 2); doc.text(l, M + 2, y + 4); y += l.length * 4 + 0.5; });
      y += 8;
    });

    const pages = doc.getNumberOfPages(), logo = brand.logo, link = /^https?:/i.test(brand.reportUrl || '') ? brand.reportUrl : '';
    for (let i = 1; i <= pages; i++) {
      doc.setPage(i); doc.setFillColor(0, 0, 0); doc.rect(0, 0, W, 17, 'F');
      if (logo) doc.addImage(logo.data, 'PNG', M, 3.5, 10 * logo.width / logo.height, 10, 'logo', 'FAST');
      font('normal', 9, [255, 255, 255]); doc.text(brand.siteName, W - M, 10, { align: 'right' });
      let x = M; const put = (t, col, url) => { font('normal', 8, col); if (url) doc.textWithLink(t, x, H - 9, { url }); else doc.text(t, x, H - 9); x += doc.getTextWidth(t); };
      put('Searched using ', GREY); put(fit(brand.reportLabel || brand.siteName, 80), link ? RED : GREY, link); put(` V:${brand.version}`, GREY);
      doc.text(`${stamp(r.searchedAt).replace(' ', ', ')} | Page ${i} of ${pages}`, W - M, H - 9, { align: 'right' });
    }
    doc.setProperties({ title: `Ownership report: ${r.root.name} (${r.root.number})`, author: brand.siteName });
    return doc;
  }

  async function buildXlsx(r, brand) {
    const wb = new global.ExcelJS.Workbook(); wb.creator = brand.siteName; wb.created = r.searchedAt;
    const F = { name: 'Arial', size: 10 }, argb = c => 'FF' + c.map(v => v.toString(16).padStart(2, '0')).join('').toUpperCase();
    const page = (o, extra) => ({ pageSetup: { paperSize: 9, orientation: o, fitToPage: true, fitToWidth: 1, fitToHeight: 0, ...extra }, headerFooter: { oddFooter: `&L&8${[brand.reportLabel, brand.siteName].filter(Boolean).join(' | ').replace(/&/g, '&&')}&R&8Page &P of &N` } });
    const head = (row, n) => { for (let i = 1; i <= n; i++) { const c = row.getCell(i); c.font = { ...F, bold: true, color: { argb: 'FFFFFFFF' } }; c.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: argb(INK) } }; c.alignment = { vertical: 'middle', wrapText: true }; } row.height = 22; };
    const body = (row, n, widths) => {
      let lines = 1;
      for (let i = 1; i <= n; i++) { const c = row.getCell(i); if (!c.font || !c.font.underline) c.font = { ...F, ...(c.font || {}), name: 'Arial', size: 10 };
        c.alignment = { vertical: 'top', horizontal: 'left', wrapText: true }; c.border = { bottom: { style: 'thin', color: { argb: argb(RULE) } } };
        const v = c.value, t = v && v.text ? v.text : v instanceof Date ? '' : String(v == null ? '' : v); lines = Math.max(lines, Math.ceil(t.length * 1.15 / widths[i - 1])); }
      row.height = lines * 13.5 + 4;
    };
    const link = n => ({ text: n, hyperlink: chLink(n) }), linkFont = { ...F, color: { argb: 'FF0563C1' }, underline: true };
    const all = r.companies.flatMap(c => c.owners.map(o => [c, o])), nAll = all.length + 1;

    const s = wb.addWorksheet('Summary', { ...page('portrait'), views: [{ showGridLines: false }] });
    const sw = [34, 28, 78]; s.columns = sw.map(width => ({ width }));
    s.getCell('A1').value = r.root.name; s.getCell('A1').font = { ...F, size: 16, bold: true }; s.getRow(1).height = 26;
    s.getCell('A2').value = `Company ownership report, searched on ${stamp(r.searchedAt).replace(' ', ' at ')}`; s.getCell('A2').font = { ...F, color: { argb: argb(GREY) } };
    let n = 4;
    const fact = (k, v, fmt, f) => { s.getCell(n, 1).value = k; s.getCell(n, 1).font = { ...F, color: { argb: argb(GREY) } }; const c = s.getCell(n, 2); c.value = v; c.font = f || F; c.alignment = { horizontal: 'left' }; if (fmt) c.numFmt = fmt; n++; };
    fact('Company number', link(r.root.number), null, linkFont); fact('Company status', r.root.status); fact('Registered in', r.root.country); fact('Registered address', r.root.address);
    const dt = r.searchedAt; fact('Searched', new Date(Date.UTC(dt.getFullYear(), dt.getMonth(), dt.getDate(), dt.getHours(), dt.getMinutes())), 'dd/mm/yyyy hh:mm');
    if (r.incomplete) { fact('Incomplete report', r.incomplete, null, { ...F, bold: true, color: { argb: argb(RED) } }); }
    n++;
    const count = (col, v) => ({ formula: `COUNTIF('All Owners'!$${col}$2:$${col}$${Math.max(nAll, 2)},"${v}")`, result: all.filter(([, o]) => (col === 'D' ? o.type : o.status) === v).length });
    fact('Companies searched', r.companies.length); fact('Active owners', count('J', 'Active')); fact('Ceased owners', count('J', 'Ceased'));
    n++; s.getCell(n, 1).value = 'Where each ownership route ends'; s.getCell(n, 1).font = { ...F, size: 12, bold: true, color: { argb: argb(RED) } }; n++;
    s.getRow(n).values = ['Owner', 'Type', 'Route from the company searched']; head(s.getRow(n), 3); n++;
    r.endPoints.forEach(e => { s.getRow(n).values = [e.name, e.type, e.route.join('  >  ')]; body(s.getRow(n), 3, sw); n++; });
    n++; s.mergeCells(n, 1, n, 3); s.getCell(n, 1).value = DISCLAIMER; s.getCell(n, 1).font = { ...F, size: 9, color: { argb: argb(GREY) } }; s.getCell(n, 1).alignment = { wrapText: true, vertical: 'top' }; s.getRow(n).height = 28;

    const a = wb.addWorksheet('All Owners', { ...page('landscape', { printTitlesRow: '1:1' }), views: [{ state: 'frozen', xSplit: 3, ySplit: 1 }] });
    const aw = [32, 14, 32, 20, 19, 14, 13, 13, 38, 11, 13, 13]; a.columns = aw.map(width => ({ width }));
    a.getRow(1).values = ['Company', 'Company number', 'Owner', 'Owner type', 'Registered in', 'Owner number', 'Shares', 'Votes', 'Other rights', 'Status', 'Notified on', 'Ceased on']; head(a.getRow(1), 12); a.getRow(1).height = 30;
    all.forEach(([c, o], i) => { const row = a.getRow(i + 2);
      row.values = [c.name, link(c.number), o.name, o.type, o.country, o.link ? link(o.number) : o.number, o.shares, o.votes, o.other, o.status, utcDate(o.notifiedOn), utcDate(o.ceasedOn)];
      row.getCell(2).font = linkFont; if (o.link) row.getCell(6).font = linkFont; [11, 12].forEach(k => { row.getCell(k).numFmt = 'dd/mm/yyyy'; });
      if (o.status === 'Ceased') for (let k = 1; k <= 12; k++) if (k !== 2 && k !== 6) row.getCell(k).font = { ...F, color: { argb: 'FF77777D' } };
      body(row, 12, aw); });
    a.autoFilter = { from: 'A1', to: { row: nAll, column: 12 } };

    const t = wb.addWorksheet('Search Details', { ...page('landscape', { printTitlesRow: '1:1' }), views: [{ state: 'frozen', ySplit: 1 }] });
    const tw = [34, 16, 30, 26, 80]; t.columns = tw.map(width => ({ width }));
    t.getRow(1).values = ['Company or owner', 'Number', 'Country as recorded', 'Country used', 'What happened']; head(t.getRow(1), 5);
    r.log.forEach((l, i) => { const row = t.getRow(i + 2); row.values = [l.name, l.number, l.raw, l.country, l.result]; body(row, 5, tw); });
    t.autoFilter = { from: 'A1', to: { row: r.log.length + 1, column: 5 } };
    return wb;
  }
  /* "25 to 50%; 75 to 100% (through a trust)" -> [75, 100]: the highest band held. */
  function bandLimits(text) {
    const bands = String(text || '').split(';').map(t => {
      const range = t.match(/(\d+) to (\d+)%/), over = t.match(/More than (\d+)%/);
      return range ? [+range[1], +range[2]] : over ? [+over[1], 100] : null;
    }).filter(Boolean).sort((x, y) => y[0] - x[0] || y[1] - x[1]);
    return bands[0] || ['', ''];
  }

  /* One row per owner and the same columns on every row, so it can be sorted, filtered or imported. */
  function buildCsv(r) {
    const byNumber = new Map(r.companies.map(c => [c.number, c]));
    // Shortest route from the company searched to each company
    const routes = new Map([[r.root.number, [r.root.number]]]), queue = [r.root.number];
    while (queue.length) {
      const n = queue.shift(), c = byNumber.get(n);
      (c ? c.owners : []).forEach(o => { if (o.child && byNumber.has(o.child) && !routes.has(o.child)) { routes.set(o.child, [...routes.get(n), o.child]); queue.push(o.child); } });
    }
    const names = path => path.map(n => byNumber.get(n).name);
    const d = r.searchedAt, searched = `${d.getFullYear()}-${p2(d.getMonth() + 1)}-${p2(d.getDate())} ${p2(d.getHours())}:${p2(d.getMinutes())}`;
    const outcome = (o, path) => {
      if (o.status === 'Ceased') return 'Past owner, not traced';
      if (!o.child) return o.endType || 'Not searched';
      if (path.includes(o.child)) return 'Circular ownership: loops back';
      return byNumber.has(o.child) ? 'Traced further' : 'Not searched';
    };
    const head = ['Searched company', 'Searched company number', 'Level', 'Company', 'Company number', 'Company status', 'Owner', 'Owner type', 'Owner number', 'Registered in', 'Country as recorded',
      'Shares', 'Shares from %', 'Shares to %', 'Votes', 'Votes from %', 'Votes to %', 'Other rights', 'Status', 'Notified on', 'Ceased on', 'Outcome', 'Route', 'Company notes', 'Owner link', 'Company link', 'Searched on', 'Search complete'];
    const rows = [];
    r.companies.forEach(c => {
      const path = routes.get(c.number) || [c.number], route = names(path);
      const row = (owner, out, last) => rows.push([r.root.name, r.root.number, path.length, c.name, c.number, c.status, ...owner, out, (last ? [...route, last] : route).join(' > '),
        (c.notes || []).join(' '), owner.link || '', chLink(c.number), searched, r.incomplete ? `No: ${r.incomplete}` : 'Yes']);
      if (!c.owners.length) row(Array(15).fill(''), c.endType || 'No owner listed', '');
      c.owners.forEach(o => {
        const cells = [o.name, o.type, o.number, o.country, o.rawCountry, o.shares, ...bandLimits(o.shares), o.votes, ...bandLimits(o.votes), o.other, o.status, o.notifiedOn, o.ceasedOn];
        cells.link = o.link ? chLink(o.number) : '';
        row(cells, outcome(o, path), o.name);
      });
    });
    // Quotes are doubled, and a leading apostrophe stops spreadsheets running text as a formula
    const cell = v => {
      let t = String(v == null ? '' : v).replace(/\s*[\r\n]+\s*/g, ' ');
      if (/^\s*[=+\-@\t]/.test(t)) t = `'${t}`;
      return `"${t.replace(/"/g, '""')}"`;
    };
    return '\uFEFF' + [head, ...rows].map(x => x.map(cell).join(',')).join('\r\n') + '\r\n';
  }
  global.UboExports = { buildPdf, buildXlsx, buildCsv, fileName, chLink, ukDate, stamp, statusText, isOrdinaryStatus, DISCLAIMER };
})(window);
