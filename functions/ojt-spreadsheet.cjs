const sheetNamespace = 'http://schemas.openxmlformats.org/spreadsheetml/2006/main';
const officeRelationships = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships';
const packageRelationships = 'http://schemas.openxmlformats.org/package/2006/relationships';
const escapeXml = value => String(value ?? '').replace(/[\x00-\x08\x0b\x0c\x0e-\x1f]/g, '')
  .replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;');

async function buildOjtSpreadsheet(rows) {
  const Zip = require('jszip');
  const zip = new Zip();
  zip.file('[Content_Types].xml', `<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">
    <Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>
    <Default Extension="xml" ContentType="application/xml"/>
    <Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>
    <Override PartName="/xl/worksheets/records.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>
  </Types>`);
  zip.file('_rels/.rels', `<Relationships xmlns="${packageRelationships}"><Relationship Id="workbook" Type="${officeRelationships}/officeDocument" Target="xl/workbook.xml"/></Relationships>`);
  zip.file('xl/workbook.xml', `<workbook xmlns="${sheetNamespace}" xmlns:r="${officeRelationships}"><sheets><sheet name="OJT records" sheetId="1" r:id="records"/></sheets></workbook>`);
  zip.file('xl/_rels/workbook.xml.rels', `<Relationships xmlns="${packageRelationships}"><Relationship Id="records" Type="${officeRelationships}/worksheet" Target="worksheets/records.xml"/></Relationships>`);
  // Use explicit string cells so even formula-looking student input is shown as text.
  const values = rows.map((row, index) => `<row r="${index + 1}">` + row.map((value, column) =>
    `<c r="${String.fromCharCode(65 + column)}${index + 1}" t="inlineStr"><is><t xml:space="preserve">${escapeXml(value)}</t></is></c>`)
    .join('') + '</row>').join('');
  zip.file('xl/worksheets/records.xml', `<worksheet xmlns="${sheetNamespace}"><sheetData>${values}</sheetData></worksheet>`);
  return zip.generateAsync({ type: 'base64', compression: 'DEFLATE' });
}

module.exports = { buildOjtSpreadsheet };
