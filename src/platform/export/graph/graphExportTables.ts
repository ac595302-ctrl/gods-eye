import { storedZip } from '../../../shared/storedZip';
import { xlsxWorkbook, XLSX_MAX_CELL_CHARS, type XlsxColumn, type XlsxSheet, type XlsxValue } from '../ooxml/xlsx';
import { GRAPH_EXPORT_LIMITS, graphExportSummary, parseGraphExportPacket, type GraphExportPacket } from './graphExportPacket';

export type GraphExportTable = { name: string; columns: XlsxColumn[]; rows: XlsxValue[][] };
const columns = (headers: string[], numeric: string[] = []): XlsxColumn[] => headers.map(name => ({ name, kind: numeric.includes(name) ? 'number' : 'text' }));
const table = (name: string, headers: string[], rows: XlsxValue[][], numeric: string[] = []): GraphExportTable => ({ name, columns: columns(headers, numeric), rows });
const dated = (time: { value: string; precision: string } | undefined | null): [string | null, string | null] => [time?.value ?? null, time?.precision ?? null];

/** A normalized set of tables, shared by CSV, XLSX, HTML and PDF.
 * Relations are rows in their own right, not flattened pairs or deduplicated names. */
export function graphExportTables(packet: GraphExportPacket): GraphExportTable[] {
  const { scope, receipt, counts } = graphExportSummary(packet);
  const members = [
    ...packet.nodes.map(node => ({ type: 'record', id: node.objectId, sources: node.sourceIds, originals: node.originals })),
    ...packet.relations.map(relation => ({ type: 'relation', id: relation.relationId, sources: relation.sourceIds, originals: relation.originals })),
  ];
  return [
    table('Scope', ['Field', 'Value'], [
      ['Title', packet.title], ['Origin', scope.origin], ['Profile', scope.profile], ['Selection', scope.selection], ['Scope', scope.label],
      ['Authorized at', receipt.authorizedAt], ['Expires at', receipt.expiresAt], ['Proof digest', receipt.proofDigest], ['Graph revision', receipt.graphRevision],
      ['Policy fingerprint', receipt.policyFingerprint], ['Export policy', receipt.exportPolicy], ['Sensitivity', receipt.sensitivity],
      ['Nodes', counts.nodes], ['Relations', counts.relations], ['Sources', counts.sources],
      ['Omitted nodes', scope.omissions.nodes], ['Omitted relations', scope.omissions.relations], ['Omitted sources', scope.omissions.sources],
    ]),
    table('Nodes', ['Object ID','Revision','Title','Kind','Subtype','Review status','Epistemic class','Latitude','Longitude','Location basis','Observed at','Time precision'],
      packet.nodes.map(item=>[item.objectId,item.revision,item.title,item.kind,item.subtype,item.reviewStatus,item.epistemicClass,item.location?.lat??null,item.location?.lng??null,item.location?.basis??null,...dated(item.observedAt)]),
      ['Revision','Latitude','Longitude']),
    table('Edges', ['Relation ID','Relation revision','Relation key','Source object ID','Target object ID','Direction','Type','Label',
      'Review status','Epistemic status','Validation status','Basis','Scheme','Valid from','From precision','Valid until','Until precision'],
      packet.relations.map(item=>[item.relationId,item.revision,item.relationKey,item.sourceObjectId,item.targetObjectId,item.direction,item.relationType,item.label,
        item.status,item.epistemicStatus,item.validationStatus,item.basis,item.scheme,item.validFrom,item.validFromPrecision??null,item.validTo,item.validToPrecision??null]), ['Relation revision']),
    table('Sources', ['Source ID','Source version','Title','Source app','Attribution','Published at','Time precision','Licence'],
      packet.sources.map(item=>[item.sourceId,item.version,item.title??null,item.sourceApp??null,item.attribution??null,...dated(item.publishedAt),item.licence??null])),
    table('Source memberships', ['Member type','Member ID','Source ID','Source version'],
      members.flatMap(member=>member.sources.map(source=>[member.type,member.id,source.sourceId,source.version]))),
    table('Original references', ['Member type','Member ID','Original ID','SHA-256'],
      members.flatMap(member=>member.originals.map(original=>[member.type,member.id,original.originalId,original.sha256]))),
  ];
}

// CSV spreadsheet readers can execute formula-looking text even inside quotes.
// Structured JSON in this ZIP retains the exact approved values for round trips.
const formula = /^[\s\u0000-\u001f\u007f\ufeff]*[=+\-@]|^[\t\r\n]/u;
function csvCell(value: XlsxValue) {
  let text = value == null ? '' : String(value);
  if (typeof value === 'string' && formula.test(text)) text = "'" + text;
  return '"' + text.replace(/"/g, '""') + '"';
}
export function graphTableCsv(value: GraphExportTable) {
  return [value.columns.map(column => csvCell(column.name)).join(','), ...value.rows.map(row=>row.map(csvCell).join(','))].join('\r\n') + '\r\n';
}
export function enforceGraphExportBytes(bytes: ArrayBuffer | Uint8Array): void {
  if (bytes.byteLength > GRAPH_EXPORT_LIMITS.fileBytes) throw Error('This graph export exceeds the local file budget.');
}
export function enforceGraphExportText(value: string): string {
  enforceGraphExportBytes(new TextEncoder().encode(value));return value;
}
export function graphExportJson(raw: unknown): string {
  return enforceGraphExportText(JSON.stringify(parseGraphExportPacket(raw), null, 2));
}
export function graphExportCsvZip(raw: unknown): ArrayBuffer {
  const packet = parseGraphExportPacket(raw);
  const entries: Array<[string,string]> = [
    ['graph.json', JSON.stringify(packet,null,2)],
    ['README.txt','Exact approved graph packet. CSV text cells that could execute as formulas are escaped with an apostrophe. Spreadsheet readers may also coerce text; graph.json is the lossless approved values. This file is not a Memory backup.'],
    ...graphExportTables(packet).map(value=>[value.name.toLowerCase().replace(/ /g,'-')+'.csv',graphTableCsv(value)] as [string,string]),
  ];
  const utf8=new TextEncoder();
  const total=entries.reduce((sum,[name,value])=>sum+utf8.encode(name).length*2+utf8.encode(value).length+76,22);
  if(total>GRAPH_EXPORT_LIMITS.fileBytes)throw Error('This graph archive exceeds the local file budget.');
  const bytes = storedZip(entries); enforceGraphExportBytes(bytes); return bytes;
}
export function graphExportXlsx(raw: unknown): ArrayBuffer {
  const packet = parseGraphExportPacket(raw);
  const sheets: XlsxSheet[] = graphExportTables(packet).map(sheet=>({...sheet,wrap:true}));
  if (sheets.some(sheet=>sheet.rows.some(row=>row.some(cell=>typeof cell==='string'&&cell.length>XLSX_MAX_CELL_CHARS))))
    throw Error('An approved field exceeds Excel’s cell limit. Export JSON to retain the complete value.');
  if (sheets.some(sheet=>sheet.rows.some(row=>row.some(cell=>typeof cell==='string'&&cell.includes('\r')))))
    throw Error('One or more fields contain carriage returns the existing Excel writer cannot preserve exactly. Use JSON or the CSV archive.');
  const bytes=xlsxWorkbook(sheets,{title:packet.title,created:new Date(packet.receipt.authorizedAt),description:'Exact approved graph selection; not a complete Memory backup.'});
  enforceGraphExportBytes(bytes);return bytes;
}
