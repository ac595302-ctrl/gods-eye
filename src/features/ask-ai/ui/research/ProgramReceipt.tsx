import React from 'react';
import type { ProgramReceipt as Receipt } from '../../../../shared/researchProgram';
import { formatDuration } from './runCardModel';

/** A program that an answer ran: what it said first, then the program itself, both in full, so a person can repeat it. */
export default function ProgramReceipt({ program }: { program: Receipt }) {
  return <div className="research-program">
    <h5>Result<small>{formatDuration(program.ms)}</small></h5>
    <pre>{program.output || 'The program wrote nothing.'}</pre>
    <h5>Program<small>JavaScript, run in a locked frame of this window</small></h5>
    <pre>{program.code}</pre>
  </div>;
}
