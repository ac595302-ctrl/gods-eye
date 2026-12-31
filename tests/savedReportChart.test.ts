import assert from 'node:assert/strict';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { SavedReportChart, type SavedChart } from '../src/features/analytics/ui/components/SavedReportChart';

const draw = (chart: SavedChart) => renderToStaticMarkup(createElement(SavedReportChart, { chart }));
const text = (html: string) => html.replace(/<[^>]+>/g, '|').replace(/\|+/g, '|');

// A pie reads as bars in order of size, with shares of the whole (30 of 120 is 25%).
const pie = draw({ title: 'Fleet', type: 'pie', data: [{ name: 'Tankers', value: 30 }, { name: 'Bulk', value: 90 }] });
assert.match(text(pie), /\|Bulk\|90\|75%\|Tankers\|30\|25%\|/);

// Bars keep the saved order and their own values; no share is added. A negative value is drawn left of the zero line.
const bars = draw({ title: 'Change', type: 'bar', data: [{ name: 'North', value: -10 }, { name: 'South', value: 30 }] });
assert.match(text(bars), /\|North\|-10\|South\|30\|/);
assert.doesNotMatch(bars, /%<\/small>/);
assert.match(bars, /left:0%;width:25%/);// -10 of a -10 to 30 scale
assert.match(bars, /left:25%;width:75%/);

// A line says its first, last, lowest and highest values in words.
const line = draw({ title: 'Price', type: 'line', data: [{ name: 'Jan', value: 5 }, { name: 'Feb', value: 2 }, { name: 'Mar', value: 9.5 }] });
assert.match(line, /aria-label="Price: from 5 at Jan to 9\.5 at Mar, lowest 2, highest 9\.5"/);
assert.match(line, /d="M0\.00 /);

// Nothing is invented for an empty chart.
assert.match(draw({ title: 'Empty', type: 'bar', data: [] }), /This chart has no values\./);
console.log('Saved report charts draw the saved values only.');
