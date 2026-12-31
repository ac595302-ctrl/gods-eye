import type { KeyLike } from './sheetKeys';

/** The keys the Sheet answers to, for its Help panel (F-407 C1c). Each key with a `probe` is pressed in a test through the
 * same key handler the grid uses, so this list cannot name a key that does nothing. Copy, cut, paste and save are
 * answered by the browser's clipboard events and the editor, and carry no probe. */

/** filter: the probe runs with a filter whose header row holds the active cell. list: with the function list open. */
export type ShortcutProbe = { editing: boolean; filter?: true; list?: true; event: Partial<KeyLike> & { key: string } };
export type Shortcut = { keys: string; does: string; probe?: ShortcutProbe };
export type ShortcutGroup = { title: string; items: Shortcut[] };

export function sheetShortcuts(mac: boolean): ShortcutGroup[] {
  const cmd = mac ? '⌘' : 'Ctrl+';
  const shift = mac ? '⇧' : 'Shift+';
  const alt = mac ? '⌥' : 'Alt+';
  const ctrl = mac ? '⌃' : 'Ctrl+';
  const primary = (event: ShortcutProbe['event']): ShortcutProbe['event'] => (mac ? { ...event, metaKey: true } : { ...event, ctrlKey: true });
  return [
    { title: 'Writing in a cell', items: [
      { keys: 'Type', does: 'Start writing in the cell (it replaces what was there)' },
      { keys: 'F2', does: 'Write in the cell, keeping what is there; F2 again switches arrows between the text and the cells', probe: { editing: false, event: { key: 'F2' } } },
      { keys: `Enter / ${shift}Enter`, does: 'Write and move down / up', probe: { editing: true, event: { key: 'Enter' } } },
      { keys: `Tab / ${shift}Tab`, does: 'Write and move right / left', probe: { editing: true, event: { key: 'Tab' } } },
      { keys: `${alt}Enter`, does: 'A new line in the cell', probe: { editing: true, event: { key: 'Enter', altKey: true } } },
      { keys: `${cmd}Enter`, does: 'Write the same entry in every selected cell', probe: { editing: true, event: primary({ key: 'Enter' }) } },
      { keys: 'Esc', does: 'Leave the cell as it was', probe: { editing: true, event: { key: 'Escape' } } },
    ] },
    { title: 'Moving and selecting', items: [
      { keys: 'Arrows', does: 'Move one cell', probe: { editing: false, event: { key: 'ArrowDown' } } },
      { keys: `${cmd}Arrows`, does: 'Jump to the edge of the data', probe: { editing: false, event: primary({ key: 'ArrowRight' }) } },
      { keys: `${shift}Arrows`, does: 'Make the selection bigger or smaller', probe: { editing: false, event: { key: 'ArrowDown', shiftKey: true } } },
      { keys: 'Home', does: 'Go to column A', probe: { editing: false, event: { key: 'Home' } } },
      { keys: `${cmd}Home / ${cmd}End`, does: 'Go to A1 / to the last cell used', probe: { editing: false, event: primary({ key: 'End' }) } },
      { keys: 'Page Up / Page Down', does: 'Move one screen up / down', probe: { editing: false, event: { key: 'PageDown' } } },
      { keys: `${alt}Page Up / ${alt}Page Down`, does: 'Move one screen left / right', probe: { editing: false, event: { key: 'PageDown', altKey: true } } },
      { keys: `${ctrl}Space`, does: 'Select the whole column', probe: { editing: false, event: { key: ' ', ctrlKey: true } } },
      { keys: `${shift}Space`, does: 'Select the whole row', probe: { editing: false, event: { key: ' ', shiftKey: true } } },
      { keys: `${cmd}A`, does: 'Select all', probe: { editing: false, event: primary({ key: 'a' }) } },
    ] },
    { title: 'Editing', items: [
      { keys: `${cmd}Z`, does: 'Undo', probe: { editing: false, event: primary({ key: 'z' }) } },
      { keys: mac ? '⇧⌘Z' : 'Ctrl+Y', does: 'Redo', probe: { editing: false, event: mac ? { key: 'z', metaKey: true, shiftKey: true } : { key: 'y', ctrlKey: true } } },
      { keys: `${cmd}C / ${cmd}X / ${cmd}V`, does: 'Copy / cut / paste (with formulas inside the sheet, as a table with other apps)' },
      { keys: `${shift}${cmd}V`, does: 'Paste values only', probe: { editing: false, event: primary({ key: 'v', shiftKey: true }) } },
      ...(mac ? [{ keys: '⌥⌘V', does: 'Paste formats only', probe: { editing: false, event: { key: '√', code: 'KeyV', metaKey: true, altKey: true } } }] : []),
      { keys: mac ? '⌃⌘V' : 'Ctrl+Alt+V', does: 'Paste special: choose what to paste, add or multiply into the cells there, skip empty cells, turn rows into columns', probe: { editing: false, event: mac ? { key: 'v', code: 'KeyV', metaKey: true, ctrlKey: true } : { key: 'v', code: 'KeyV', ctrlKey: true, altKey: true } } },
      { keys: 'Delete / Backspace', does: 'Clear the contents', probe: { editing: false, event: { key: 'Delete' } } },
      { keys: `${shift}F2`, does: 'Add or edit the note on the cell; Escape keeps it and goes back to the cells', probe: { editing: false, event: { key: 'F2', shiftKey: true } } },
      { keys: `${cmd}D / ${cmd}R`, does: 'Fill down / right: copy the first row or column of the selection into the rest (one row or column takes the one before it)', probe: { editing: false, event: primary({ key: 'd' }) } },
      { keys: 'Drag the square on the selection\'s corner', does: 'Fill: continue a series (1, 2, 3; dates; Item 1, Item 2; month and day names) or repeat the cells; hold ' + (mac ? '⌥' : 'Ctrl') + ' to switch between the two' },
    ] },
    { title: 'Rows, columns and cells', items: [
      { keys: `${cmd}${alt}=`, does: 'Insert: whole rows or columns at once when they are selected; otherwise choose how the cells move', probe: { editing: false, event: primary({ key: '=', altKey: true, code: 'Equal' }) } },
      { keys: `${cmd}${alt}-`, does: 'Delete: whole rows or columns at once when they are selected; otherwise choose how the cells move', probe: { editing: false, event: primary({ key: '-', altKey: true, code: 'Minus' }) } },
      { keys: `${shift}F10, or right-click`, does: 'The menu for the selected cells, rows or columns: insert, delete, hide, show, clear', probe: { editing: false, event: { key: 'F10', shiftKey: true } } },
    ] },
    { title: 'Formatting', items: [
      { keys: `${cmd}B / ${cmd}I / ${cmd}U`, does: 'Bold / italic / underline', probe: { editing: false, event: primary({ key: 'b' }) } },
      { keys: mac ? '⇧⌘. / ⇧⌘,' : 'Ctrl+Shift+. / Ctrl+Shift+,', does: 'A larger / smaller font size', probe: { editing: false, event: primary({ key: '>', shiftKey: true, code: 'Period' }) } },
      { keys: mac ? '⇧⌘X' : 'Ctrl+5', does: 'Strikethrough', probe: { editing: false, event: mac ? { key: 'x', metaKey: true, shiftKey: true } : { key: '5', ctrlKey: true, code: 'Digit5' } } },
      { keys: `${ctrl}${shift}1`, does: 'Number with two decimals and thousands', probe: { editing: false, event: { key: '!', ctrlKey: true, shiftKey: true, code: 'Digit1' } } },
      { keys: `${ctrl}${shift}2 / 3`, does: 'Time / date', probe: { editing: false, event: { key: '@', ctrlKey: true, shiftKey: true, code: 'Digit2' } } },
      { keys: `${ctrl}${shift}4 / 5 / 6`, does: 'Currency / percent / scientific', probe: { editing: false, event: { key: '%', ctrlKey: true, shiftKey: true, code: 'Digit5' } } },
    ] },
    { title: 'Formulas', items: [
      { keys: '=', does: 'Start a formula; a list of functions opens as you type a name' },
      { keys: 'Tab or Enter in the list', does: 'Take the chosen function', probe: { editing: true, list: true, event: { key: 'Tab' } } },
      { keys: 'Arrows after = ( , or an operator', does: 'Point at a cell; with Shift, at an area', probe: { editing: true, event: { key: 'ArrowDown' } } },
      { keys: 'F4', does: 'Switch the reference at the caret: A1, $A$1, A$1, $A1', probe: { editing: true, event: { key: 'F4' } } },
      { keys: `${shift}F1`, does: 'Show or hide the formula help: the arguments of the function being written, the one at the caret marked', probe: { editing: true, event: { key: 'F1', shiftKey: true } } },
      { keys: mac ? '⇧⌘T' : 'Alt+=', does: 'AutoSum', probe: { editing: false, event: mac ? { key: 't', metaKey: true, shiftKey: true } : { key: '=', altKey: true, code: 'Equal' } } },
    ] },
    { title: 'Find and replace', items: [
      { keys: `${cmd}F`, does: 'Find: matches are marked; Enter goes to the next, Shift+Enter to the one before', probe: { editing: false, event: primary({ key: 'f' }) } },
      { keys: mac ? '⇧⌘H or ⌃H' : 'Ctrl+H', does: 'Find and replace', probe: { editing: false, event: mac ? { key: 'h', metaKey: true, shiftKey: true } : { key: 'h', ctrlKey: true } } },
      { keys: mac ? '⌘G / ⇧⌘G' : 'F3 / Shift+F3', does: 'The next / previous match of the last search', probe: { editing: false, event: mac ? { key: 'g', metaKey: true } : { key: 'F3' } } },
    ] },
    { title: 'Tables, sort and filter', items: [
      { keys: `${cmd}T`, does: 'Make a table from the data around the cell (it grows as rows and columns are typed next to it)', probe: { editing: false, event: primary({ key: 't' }) } },
      { keys: mac ? '⇧⌘L' : 'Ctrl+Shift+L', does: 'Make a filter on the data, or remove it', probe: { editing: false, event: primary({ key: 'L', shiftKey: true }) } },
      { keys: `${alt}↓ on a filter's header`, does: 'Open that column\'s filter: sort, choose values or a test', probe: { editing: false, filter: true, event: { key: 'ArrowDown', altKey: true } } },
    ] },
    { title: 'Sheets and saving', items: [
      { keys: `${ctrl}Page Up / ${ctrl}Page Down`, does: 'The previous / next sheet', probe: { editing: false, event: { key: 'PageDown', ctrlKey: true } } },
      { keys: '← / → on a sheet tab', does: 'The previous / next sheet tab (Home and End: the first and last)' },
      { keys: `${shift}F10 on a sheet tab, or right-click it`, does: 'That sheet\'s menu: rename, duplicate, move, tab colour, hide, show hidden sheets, delete' },
      { keys: 'Drag a sheet tab', does: 'Move the sheet to another place among the tabs' },
      { keys: mac ? '⌃ scroll, or a pinch' : 'Ctrl+scroll, or a pinch', does: 'Zoom the sheet with the mouse or the trackpad' },
      { keys: `${cmd}S`, does: 'Save to Memory' },
    ] },
  ];
}
