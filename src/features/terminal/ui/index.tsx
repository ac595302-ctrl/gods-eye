import { useNavigate } from 'react-router-dom';

/** The old terminal route. Its views live in the Stock Desk; a saved link still finds the way. */
export default function Terminal() {
  const navigate = useNavigate();
  return (
    <div className="flex h-full flex-col items-center justify-center p-8 text-center">
      <h1 className="text-lg font-semibold text-(--ge-ink)">The terminal is now the Stock Desk</h1>
      <p className="mt-2 max-w-md text-sm leading-relaxed text-(--ge-ink-2)">Market views, screeners, strategies, watchlists and stock news are in Global Feed, Finance, Stock Desk.</p>
      <button type="button" onClick={() => navigate('/dashboard/alco')} className="ge-btn ge-btn-primary mt-5">Open Stock Desk</button>
    </div>
  );
}
