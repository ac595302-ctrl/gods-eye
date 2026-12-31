import { Fragment } from 'react';
import type { AlertDatasetRef, DatasetAlertRow } from '../shared/alertTypes';
import { datasetRowSentence, revisedRowParts } from '../shared/datasetAlertText';

const Whole = ({ children }: { children: string }) => <span className="alerts-whole">{children}</span>;

/** One row a data rule found, as a list item. A figure reported again sets out what it is and the two values on one line,
 * and the two reports under it; dates, accession numbers and periods are never split across lines. */
export function DatasetRowItem({ row, column, days }: { row: DatasetAlertRow; column: AlertDatasetRef['column']; days?: number }) {
  const revised = revisedRowParts(row, column?.unit);
  if (!revised) return <li><span>{datasetRowSentence(row, { column }, days)}</span></li>;
  const report = (part: { edition: string; time: string | null }) => <><Whole>{part.edition}</Whole>{part.time && <> on <Whole>{part.time}</Whole></>}</>;
  return <li className="alerts-revised-row">
    <span>{revised.figure.map((part, index) => <Fragment key={index}>{index > 0 && ' · '}<Whole>{part}</Whole></Fragment>)}: <strong>{revised.value}</strong>, was {revised.was}{revised.change && <> (<Whole>{revised.change}</Whole>)</>}</span>
    <small>{report(revised.now)}, after {report(revised.before)}</small>
  </li>;
}
