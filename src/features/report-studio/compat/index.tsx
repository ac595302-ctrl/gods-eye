import React from 'react';
import { Navigate, useLocation } from 'react-router-dom';
import ReportStudio from '../ui/ReportStudio';

/** Saved links remain recoverable; new generation is exclusively Report Studio/Codex. */
export default function LegacyReportRoute({ launchData,windowId }: { launchData?: unknown;windowId?:string }) {
  const location = useLocation();
  return location.pathname === '/dashboard/dossier'
    ? <Navigate to="/dashboard/report-studio" replace state={launchData || location.state}/>
    : <ReportStudio launchData={launchData} windowId={windowId}/>;
}
