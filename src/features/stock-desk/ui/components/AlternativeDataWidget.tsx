import { AlternativeDataHighlights } from "./AlternativeDataHighlights";
/** Asset and overview share source contracts, disclosures and current controls.
 * Unknown companies stay unavailable rather than guessing a first-word match. */
export function AlternativeDataWidget({
  symbol,
  companyName,
}: {
  symbol: string;
  companyName: string;
}) {
  return (
    <AlternativeDataHighlights
      symbols={[symbol]}
      scopedSymbol={symbol}
      companyName={companyName}
    />
  );
}
