import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { SCENE_CODE_BYTES } from '../../../shared/researchScene';
import { SituationCard, type SituationCardProps } from './SituationCard';

type Picture = Pick<SituationCardProps, 'name' | 'watch' | 'changedAt'> & { report: NonNullable<SituationCardProps['report']> };

/** The host already draws scenes, validates citation actions and supplies the land paths.
 * This program only returns literal data. React escapes text as markup. JSON quoting and
 * escaping Markdown delimiters keep imported titles out of both code and report syntax. */
export function situationCardScene({ name, watch, changedAt, report }: Picture) {
  const html = renderToStaticMarkup(<SituationCard name={name} watch={watch} changedAt={changedAt} report={report} />);
  const literal = JSON.stringify({ html, state: {} })
    .replace(/[`\[\]\u2028\u2029]/g, char => '\\u' + char.charCodeAt(0).toString(16).padStart(4, '0'));
  const code = '/* godseye-situation-v1 */ return ' + literal;
  if (new TextEncoder().encode(code).length > SCENE_CODE_BYTES) throw Error('This situation card exceeds the drawing limit.');
  return '```godseye-scene\n' + code + '\n```';
}
