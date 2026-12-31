import { xlsxWorkbook, type XlsxSheet } from '../../export/ooxml/xlsx';
import type { DatasetTemplate, TemplateTable } from './datasetTemplates';

/**
 * A blank workbook for one template table (F-407 Phase B): a "Rows" sheet with only the template's headers, ready to be
 * filled in, an "About columns" sheet that says what goes in each column (with a made-up example, labelled as made up,
 * kept off the Rows sheet so it can never be read as data), and a "Template" sheet with the table's purpose, key, the
 * cadence and the limits. Built in memory in the browser; nothing is sent anywhere.
 */
const TYPE_TEXT = { number: 'Number', text: 'Text', boolean: 'True or false', date: 'Date (YYYY-MM-DD)', datetime: 'Date and time in UTC (YYYY-MM-DDTHH:MM:SSZ)' } as const;

export function templateWorkbookSheets(template: DatasetTemplate, table: TemplateTable): XlsxSheet[] {
  const name = (slot: string) => table.columns.find(column => column.slot === slot)?.name ?? slot;
  const required = (slot: string) => table.columns.find(column => column.slot === slot)?.required;
  const group = (table.oneOf ?? []).map(slots => slots.map(name).join(', or '));
  const needed = (slot: string) => required(slot) ? 'Yes' : (table.oneOf ?? []).some(slots => slots.includes(slot)) ? 'One of these' : 'No';
  const hours = (value: number) => value % 24 === 0 ? `${value / 24} ${value === 24 ? 'day' : 'days'}` : `${value} hours`;
  const facts: Array<[string, string]> = [
    ['Template', `${template.title}, version ${template.version}`],
    ['Table', table.title],
    ['Purpose', table.purpose],
    ['Each row is identified by', `${table.keys.map(key => key.map(name).join(' + ')).join(', or ')}${table.keys.length > 1 ? ' (the first of these the file has)' : ''}`],
    ...group.map((text, index) => [index ? '' : 'At least one of', text] as [string, string]),
    ...(table.cadence ? [['New data expected', `Every ${hours(table.cadence.expectedHours)}; marked late after ${hours(table.cadence.staleAfterHours)}`] as [string, string]] : []),
    ...table.notes.map((note, index) => [index ? '' : 'How it is counted', note] as [string, string]),
    ...template.limits.map((limit, index) => [index ? '' : 'Limits', limit] as [string, string]),
    ['This file', 'Fill in the Rows sheet, one row per line of data, and add it in Analytics → Live data with this template. The example values on “About columns” are made up.'],
  ];
  return [
    { name: 'Rows', columns: table.columns.map(column => ({ name: column.name, kind: column.type, width: Math.min(40, Math.max(12, column.name.length + 4)) })), rows: [] },
    {
      name: 'About columns', wrap: true,
      columns: [{ name: 'Column', kind: 'text', width: 24 }, { name: 'Type', kind: 'text', width: 26 }, { name: 'Needed', kind: 'text', width: 14 }, { name: 'What goes in it', kind: 'text', width: 60 }, { name: 'Unit', kind: 'text', width: 8 }, { name: 'Example (made up)', kind: 'text', width: 22 }],
      rows: table.columns.map(column => [column.name, TYPE_TEXT[column.type], needed(column.slot), column.meaning, column.unit ?? '', String(column.example)]),
    },
    { name: 'Template', header: false, wrap: true, columns: [{ name: '', kind: 'text', width: 26 }, { name: '', kind: 'text', width: 90 }], rows: facts },
  ];
}

export const templateWorkbookName = (template: DatasetTemplate, table: TemplateTable) =>
  `${template.title} - ${table.title} (blank).xlsx`.replace(/[\\/:*?"<>|]+/g, ' ');

export function templateWorkbook(template: DatasetTemplate, table: TemplateTable, created = new Date()): ArrayBuffer {
  return xlsxWorkbook(templateWorkbookSheets(template, table), { title: `${template.title}: ${table.title}`, created, description: `A blank ${table.title} table for the ${template.title} template, written by God's Eye.` });
}
